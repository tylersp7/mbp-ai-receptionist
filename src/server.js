// src/server.js
import 'dotenv/config';
import express from 'express';
import http from 'http';
import { WebSocketServer } from 'ws';
import twilioWebhook from './twilioWebhook.js';
import { makeMediaSocket } from './mediaSocket.js';
import twilioSay from './twilioSay.js';
import twilioHangup from './twilioHangup.js';
import { metrics } from './utils/metrics.js';
import { RateLimiter } from './utils/rateLimiter.js';
import { sessions } from './session.js';

// ---- Env validation ----
const required = [
  'PUBLIC_BASE_URL',
  'PUBLIC_WS_URL',
  'TWILIO_ACCOUNT_SID',
  'TWILIO_AUTH_TOKEN',
  'DEEPGRAM_API_KEY',
  'OPENAI_API_KEY',
  'GMAIL_USER',
  'EMAIL_TO'
];
const missing = required.filter(k => !process.env[k]);
if (missing.length) {
  console.error('Missing env:', missing.join(', '));
  process.exit(1);
}

// Warn (don’t crash) if neither Gmail OAuth nor App Password is configured
if (
  !process.env.GMAIL_APP_PASSWORD &&
  !(process.env.GMAIL_CLIENT_ID && process.env.GMAIL_CLIENT_SECRET && process.env.GMAIL_REFRESH_TOKEN)
){
  console.warn('[warn] Gmail not fully configured: set GMAIL_APP_PASSWORD or OAuth2 (GMAIL_CLIENT_ID/SECRET/REFRESH_TOKEN)');
}

const app = express();

// Hide the 'X-Powered-By: Express' header
app.disable('x-powered-by');

// Rate limiter for webhook endpoints
const webhookLimiter = new RateLimiter(30, 60000); // 30 requests per minute

app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// TwiML endpoints
app.post('/twilio/say', twilioSay);
app.post('/twilio/hangup', twilioHangup);

// Enhanced health check with metrics
app.get('/health', (_req, res) => {
  const health = {
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    sessions: sessions.size,
    memory: process.memoryUsage(),
    metrics: process.env.EXPOSE_METRICS === 'true' ? metrics.getSnapshot() : undefined
  };
  
  // Check for warning conditions
  if (sessions.size > 800) {
    health.status = 'warning';
    health.warning = 'High session count';
  }
  
  if (process.memoryUsage().heapUsed > 500 * 1024 * 1024) { // 500MB
    health.status = 'warning';
    health.warning = 'High memory usage';
  }
  
  res.status(health.status === 'healthy' ? 200 : 503).json(health);
});

// Voice webhook with rate limiting
app.post('/twilio/voice', (req, res, next) => {
  const ip = req.ip || req.connection.remoteAddress;
  
  if (!webhookLimiter.isAllowed(ip)) {
    metrics.incrementCounter('webhook.rate_limited');
    return res.status(429).send('Too many requests');
  }
  
  metrics.incrementCounter('webhook.voice');
  twilioWebhook(req, res, next);
});

// HTTP server + WebSocket server
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/stream' });

wss.on('connection', (ws, req) => {
  console.log('[WS] New Twilio media stream connection');
  metrics.incrementCounter('ws.connections');
  metrics.setGauge('ws.active', wss.clients.size);
  
  const cleanup = makeMediaSocket(ws);
  
  ws.on('close', () => {
    cleanup();
    metrics.setGauge('ws.active', wss.clients.size);
  });
  
  ws.on('error', (e) => {
    console.error('[WS ERROR]', e);
    metrics.incrementCounter('ws.errors');
  });
});

const PORT = process.env.PORT || 8080;
server.listen(PORT, () => console.log(`AI Receptionist listening on :${PORT}`));

// Track TCP sockets to enable hard shutdown if needed
const sockets = new Set();
server.on('connection', (socket) => {
  sockets.add(socket);
  socket.on('close', () => sockets.delete(socket));
});

// Graceful shutdown for Render / PaaS signals
function gracefulShutdown(signal) {
  console.log(`[${signal}] graceful shutdown start`);

  // Politely close WS clients (triggers your ws 'close' handlers -> summaries)
  try {
    for (const client of wss.clients) {
      try { client.close(1001, 'server shutting down'); } catch {}
    }
    wss.close(() => console.log('[WS] server closed'));
  } catch (e) {
    console.error('[WS] close error', e);
  }

  // Stop accepting new HTTP connections; let in-flight complete
  server.close(() => {
    console.log('[HTTP] server closed');
    // Ensure all open sockets are destroyed
    for (const s of sockets) {
      try { s.destroy(); } catch {}
    }
    process.exit(0);
  });

  // Hard timeout fallback
  setTimeout(() => {
    console.warn('Forcing shutdown after grace period');
    process.exit(0);
  }, Number(process.env.SHUTDOWN_TIMEOUT_MS || 10000)).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT',  () => gracefulShutdown('SIGINT'));
