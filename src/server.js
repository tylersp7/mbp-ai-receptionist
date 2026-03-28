/**
 * AI Receptionist Server - Main Entry Point
 * 
 * This is the core Express server for the AI-powered phone receptionist system.
 * It handles HTTP webhooks from Twilio, manages WebSocket connections for real-time
 * audio streaming, and provides health monitoring endpoints.
 * 
 * Architecture:
 * - Express HTTP server for Twilio webhook endpoints
 * - WebSocket server for real-time audio streaming
 * - Rate limiting for webhook security
 * - Graceful shutdown handling for PaaS deployment
 * - Health monitoring with metrics collection
 * 
 * @fileoverview Main server entry point with HTTP and WebSocket functionality
 */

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
import { validateTwilioSignature } from './utils/twilioAuth.js';

/**
 * Environment Configuration Validation
 * 
 * Validates that all required environment variables are present before starting
 * the server. Critical for preventing runtime failures from missing config.
 * 
 * Implementation Notes:
 * - Exits immediately if any required variables are missing
 * - Gmail auth is validated separately (OAuth2 OR App Password required)
 * - Uses warning for Gmail config to allow development without email
 * 
 * Performance Considerations:
 * - Validation runs once at startup, no runtime impact
 * - Early exit prevents resource allocation if misconfigured
 */

// ---- Environment validation ----
const required = [
  'PUBLIC_BASE_URL',    // Base URL for Twilio webhook callbacks
  'PUBLIC_WS_URL',      // WebSocket URL for audio streaming
  'TWILIO_ACCOUNT_SID', // Twilio account identifier
  'TWILIO_AUTH_TOKEN',  // Twilio authentication token
  'DEEPGRAM_API_KEY',   // Speech-to-text API key
  'ANTHROPIC_API_KEY',  // Claude LLM API key for conversation handling
  'GMAIL_USER',         // Gmail account for sending summaries
  'EMAIL_TO'            // Destination email for call summaries
];

// Check for missing required environment variables
const missing = required.filter(k => !process.env[k]);
if (missing.length) {
  console.error('Missing required environment variables:', missing.join(', '));
  process.exit(1);
}

// Warn (don't crash) if neither Gmail OAuth nor App Password is configured
// This allows development/testing without email functionality
if (
  !process.env.GMAIL_APP_PASSWORD &&
  !(process.env.GMAIL_CLIENT_ID && process.env.GMAIL_CLIENT_SECRET && process.env.GMAIL_REFRESH_TOKEN)
){
  console.warn('[warn] Gmail not fully configured: set GMAIL_APP_PASSWORD or OAuth2 (GMAIL_CLIENT_ID/SECRET/REFRESH_TOKEN)');
}

/**
 * Express Application Setup
 * 
 * Configures the Express application with security, rate limiting, and middleware.
 * 
 * Security Notes:
 * - Removes Express version header to reduce attack surface
 * - Rate limiting prevents webhook abuse and DoS attacks
 * - JSON/URL-encoded parsing for Twilio webhook payloads
 */

const app = express();

// Security: Hide the 'X-Powered-By: Express' header to reduce fingerprinting
app.disable('x-powered-by');

// Rate limiter for webhook endpoints to prevent abuse
// PERFORMANCE FIX: Increased from 30 to 100 req/min to prevent blocking legitimate rapid webhooks during active calls
// Active conversations can generate many webhook calls for audio packets and status updates
const webhookLimiter = new RateLimiter(100, 60000); // 100 requests per minute (was 30)

// Middleware for parsing Twilio webhook payloads
app.use(express.urlencoded({ extended: true })); // Form data from Twilio
app.use(express.json()); // JSON payloads if needed

/**
 * TwiML Response Endpoints
 * 
 * These endpoints handle Twilio's TwiML responses for text-to-speech and call termination.
 * Called via Twilio's REST API to control active calls.
 */

// TwiML endpoints for call control (Twilio signature validated)
app.post('/twilio/say', validateTwilioSignature, twilioSay);       // Text-to-speech endpoint
app.post('/twilio/hangup', validateTwilioSignature, twilioHangup); // Call termination endpoint

// Voicemail fallback (used when main app is down)
import twilioFallback, { twilioFallbackComplete } from './twilioFallback.js';
app.post('/twilio/fallback', validateTwilioSignature, twilioFallback);
app.post('/twilio/fallback-complete', validateTwilioSignature, twilioFallbackComplete);

// Recording status callback — logs recording URL for DB storage (Twilio signature validated)
app.post('/twilio/recording-status', validateTwilioSignature, (req, res) => {
  const { CallSid, RecordingUrl, RecordingSid, RecordingStatus } = req.body || {};
  if (RecordingStatus === 'completed' && RecordingUrl) {
    console.log('[Recording] Completed:', RecordingSid, 'URL:', RecordingUrl, 'Call:', CallSid);
    // Store recording URL in DB (async, non-blocking)
    import('./db.js').then(({ saveCall }) =>
      saveCall({ callId: CallSid, recordingUrl: `${RecordingUrl}.mp3` })
    ).catch(e => console.error('[Recording] DB save error:', e.message));
  }
  res.sendStatus(204);
});

// Analytics endpoint (Tailscale-only access recommended via nginx)
import { getAnalyticsJson } from './analytics.js';
app.get('/api/analytics', async (req, res) => {
  try {
    const days = parseInt(req.query.days) || 30;
    const data = await getAnalyticsJson(days);
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * Enhanced Health Check Endpoint
 * 
 * Provides comprehensive system health information including memory usage,
 * active sessions, uptime, and optional metrics. Used by monitoring systems
 * and load balancers to determine server health.
 * 
 * @route GET /health
 * @returns {Object} Health status object with system metrics
 * 
 * Implementation Notes:
 * - Returns 200 for healthy, 503 for warning/unhealthy
 * - Monitors session count and memory usage for warnings
 * - Metrics exposure controlled by EXPOSE_METRICS env var
 * 
 * Performance Considerations:
 * - Lightweight check suitable for frequent polling
 * - Memory thresholds tuned for typical PaaS deployments
 */
app.get('/health', (_req, res) => {
  const health = {
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    sessions: sessions.size,
    memory: process.memoryUsage(),
    // Only expose detailed metrics if explicitly enabled (security consideration)
    metrics: process.env.EXPOSE_METRICS === 'true' ? metrics.getSnapshot() : undefined
  };
  
  // Check for warning conditions that indicate potential issues
  if (sessions.size > 800) {
    health.status = 'warning';
    health.warning = 'High session count';
  }
  
  // 500MB heap usage threshold - adjust based on deployment environment
  if (process.memoryUsage().heapUsed > 500 * 1024 * 1024) { // 500MB
    health.status = 'warning';
    health.warning = 'High memory usage';
  }
  
  // Return appropriate HTTP status code for load balancer health checks
  res.status(health.status === 'healthy' ? 200 : 503).json(health);
});

/**
 * Twilio Voice Webhook Endpoint with Rate Limiting
 * 
 * Primary entry point for incoming phone calls. Twilio POSTs call data here
 * when a call is initiated. Includes rate limiting for security and DDoS protection.
 * 
 * @route POST /twilio/voice
 * @param {Object} req - Express request object with Twilio call data
 * @param {Object} res - Express response object for TwiML
 * @param {Function} next - Express next middleware function
 * 
 * Implementation Notes:
 * - Rate limiting by IP address prevents webhook abuse
 * - Metrics tracking for monitoring and debugging
 * - Delegates actual webhook processing to twilioWebhook module
 * 
 * Error Handling:
 * - Returns 429 for rate limit violations
 * - Metrics capture both successful and rate-limited requests
 */
app.post('/twilio/voice', validateTwilioSignature, (req, res, next) => {
  // Extract client IP for rate limiting (handle proxy headers)
  const ip = req.ip || req.connection.remoteAddress;
  
  // Apply rate limiting to prevent webhook abuse
  if (!webhookLimiter.isAllowed(ip)) {
    metrics.incrementCounter('webhook.rate_limited');
    return res.status(429).send('Too many requests');
  }
  
  // Track successful webhook requests
  metrics.incrementCounter('webhook.voice');
  
  // Delegate to the main webhook handler
  twilioWebhook(req, res, next);
});

/**
 * WebSocket Server Setup
 * 
 * Creates combined HTTP/WebSocket server for handling both webhook requests
 * and real-time audio streaming. The WebSocket connection is used for bidirectional
 * audio communication with Twilio's media streams.
 * 
 * Architecture Notes:
 * - Single server handles both HTTP and WebSocket protocols
 * - WebSocket path '/stream' matches Twilio media stream configuration
 * - Each connection gets its own mediaSocket handler for isolation
 */

// Combined HTTP server with WebSocket support
const server = http.createServer(app);
const wss = new WebSocketServer({ 
  server, 
  path: '/stream' // Must match Twilio media stream webhook URL
});

/**
 * WebSocket Connection Handler
 * 
 * Handles new WebSocket connections from Twilio media streams. Each connection
 * represents a single phone call and gets its own media processing pipeline.
 * 
 * @param {WebSocket} ws - WebSocket connection from Twilio
 * @param {Object} req - HTTP upgrade request object
 * 
 * Implementation Notes:
 * - Each connection is isolated with its own cleanup function
 * - Metrics tracking for connection monitoring
 * - Error handling prevents one bad connection from affecting others
 * 
 * Performance Considerations:
 * - Connection count tracking for capacity planning
 * - Cleanup function prevents memory leaks on disconnect
 */
wss.on('connection', (ws, req) => {
  console.log('[WS] New Twilio media stream connection');
  
  // Track connection metrics for monitoring
  metrics.incrementCounter('ws.connections');
  metrics.setGauge('ws.active', wss.clients.size);
  
  // Create isolated media processing pipeline for this call
  const cleanup = makeMediaSocket(ws);
  
  // Handle graceful connection close
  ws.on('close', () => {
    cleanup(); // Clean up resources for this connection
    metrics.setGauge('ws.active', wss.clients.size);
  });
  
  // Handle connection errors without crashing server
  ws.on('error', (e) => {
    console.error('[WS ERROR]', e);
    metrics.incrementCounter('ws.errors');
  });
});

/**
 * Server Startup
 * 
 * Starts the HTTP/WebSocket server on the configured port. Uses PORT environment
 * variable for PaaS deployment compatibility, falls back to 8080 for development.
 */

const PORT = process.env.PORT || 8080;

// Initialize database before starting server
import { initDb } from './db.js';
await initDb();

server.listen(PORT, () => console.log(`AI Receptionist listening on :${PORT}`));

/**
 * TCP Socket Tracking for Graceful Shutdown
 * 
 * Tracks all active TCP connections to enable forced closure during shutdown.
 * Required for PaaS environments that enforce strict shutdown timeouts.
 * 
 * Implementation Notes:
 * - Set automatically removes closed sockets via event handlers
 * - Used only during emergency shutdown scenarios
 */

// Track TCP sockets to enable hard shutdown if needed
const sockets = new Set();
server.on('connection', (socket) => {
  sockets.add(socket);
  socket.on('close', () => sockets.delete(socket));
});

/**
 * Graceful Shutdown Handler
 * 
 * Implements graceful shutdown for PaaS deployment environments (Render, Heroku, etc.).
 * Ensures active calls are properly terminated and summaries are sent before exit.
 * 
 * @param {string} signal - The shutdown signal received (SIGTERM, SIGINT)
 * 
 * Implementation Notes:
 * - Phase 1: Close WebSocket connections (triggers call summaries)
 * - Phase 2: Stop accepting new HTTP connections
 * - Phase 3: Force close remaining sockets after timeout
 * - Hard timeout prevents hanging on stuck connections
 * 
 * Error Handling:
 * - Each phase wrapped in try-catch to prevent shutdown failures
 * - Timeout ensures process exits even if cleanup fails
 * 
 * Performance Considerations:
 * - WebSocket close triggers summary email sending
 * - Timeout configurable via SHUTDOWN_TIMEOUT_MS (default 10s)
 */
function gracefulShutdown(signal) {
  console.log(`[${signal}] graceful shutdown start`);

  // PERFORMANCE FIX: Clean up rate limiter interval to prevent memory leak
  // Must destroy rate limiter before shutdown to clear scheduled interval
  try {
    webhookLimiter.destroy();
    console.log('[RateLimiter] Cleaned up');
  } catch (e) {
    console.error('[RateLimiter] cleanup error', e);
  }

  // Phase 1: Politely close WebSocket clients
  // This triggers the 'close' event handlers which send summary emails
  try {
    for (const client of wss.clients) {
      try { 
        client.close(1001, 'server shutting down'); 
      } catch {}
    }
    wss.close(() => console.log('[WS] server closed'));
  } catch (e) {
    console.error('[WS] close error', e);
  }

  // Phase 2: Stop accepting new HTTP connections; let in-flight complete
  server.close(() => {
    console.log('[HTTP] server closed');
    
    // Phase 3: Force close any remaining TCP sockets
    for (const s of sockets) {
      try { s.destroy(); } catch {}
    }
    
    process.exit(0);
  });

  // Hard timeout fallback to prevent hanging
  // PaaS platforms typically allow 10-30 seconds for graceful shutdown
  setTimeout(() => {
    console.warn('Forcing shutdown after grace period');
    process.exit(0);
  }, Number(process.env.SHUTDOWN_TIMEOUT_MS || 10000)).unref();
}

// Register signal handlers for graceful shutdown
process.on('SIGTERM', () => gracefulShutdown('SIGTERM')); // PaaS shutdown
process.on('SIGINT',  () => gracefulShutdown('SIGINT'));  // Ctrl+C in development
