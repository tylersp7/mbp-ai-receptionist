import 'dotenv/config';
import express from 'express';
import http from 'http';
import { WebSocketServer } from 'ws';
import twilioWebhook from './twilioWebhook.js';
import { makeMediaSocket } from './mediaSocket.js';
import twilioSay from './twilioSay.js';
import twilioHangup from './twilioHangup.js';

const app = express();
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.post('/twilio/say', twilioSay);
app.post('/twilio/hangup', twilioHangup);

app.get('/health', (_req, res) => res.status(200).send('ok'));
app.post('/twilio/voice', twilioWebhook);

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/stream' });

wss.on('connection', (ws, req) => {
  console.log('[WS] New Twilio media stream connection');
  const cleanup = makeMediaSocket(ws, req);
  ws.on('close', cleanup);
});

const PORT = process.env.PORT || 8080;
server.listen(PORT, () => console.log(`AI Receptionist listening on :${PORT}`));
