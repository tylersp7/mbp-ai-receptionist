import { createClient, LiveTranscriptionEvents } from '@deepgram/sdk';
import { OpenAI } from 'openai';
import { makeLLM } from './llm.js';
import { sendEmail } from './sendEmailGmail.js';
import { sendSMS } from './sms.js';

const deepgram = createClient(process.env.DEEPGRAM_API_KEY);
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

export function makeMediaSocket(ws) {
  let callId = null;
  let transcript = [];
  let lead = { name: null, email: null, company: null, volume: null, tool: null, phone: null, intent: null };
  let closed = false;
  let keepAlive; // Deepgram v3: keep-alive during long silences

  // Open a Deepgram live connection
  const dg = deepgram.listen.live({
    model: 'nova-3',
    punctuate: true,
    interim_results: true,
    encoding: 'mulaw',     // Twilio sends mu-law 8 kHz
    sample_rate: 8000
  });

  // LLM brain
  const llm = makeLLM({
    onSay: async (text) => await speakText(ws, text),
    onHangup: () => safeClose(ws),
    onLead: (fields) => Object.assign(lead, fields),
    onSendSMS: async (to) => {
      if (!to) return;
      const url = process.env.BOOKING_URL || 'https://mybookkeepingpro.com/contact/';
      await sendSMS({ to, body: `Thanks for calling My Bookkeeping Pro! Book a time here: ${url}` });
    }
  });

  dg.on(LiveTranscriptionEvents.Open, () => {
    console.log('Deepgram: open');
    // Send keepalives so long calls don’t time out
    keepAlive = setInterval(() => {
      if (dg.getReadyState && dg.getReadyState() === 1) dg.keepAlive();
    }, 8000);
  });

  dg.on(LiveTranscriptionEvents.Transcript, (msg) => {
    const alt = msg.channel?.alternatives?.[0];
    const text = alt?.transcript?.trim();
    if (!text) return;
    transcript.push({ from: 'caller', text, final: msg.speech_final });
    if (msg.speech_final) llm.hear(text);
  });

  dg.on(LiveTranscriptionEvents.Error, (e) => console.error('Deepgram error', e));
  dg.on(LiveTranscriptionEvents.Close, () => clearInterval(keepAlive));

  ws.on('message', async (msg) => {
    try {
      const json = JSON.parse(msg.toString());
      switch (json.event) {
        case 'start':
          callId = json.start?.callSid;
          console.log('[Twilio start]', callId);
          llm.start();
          break;
        case 'media':
           // Twilio payload is base64 μ-law@8kHz → decode to raw bytes for Deepgram v3
           const audioB64 = json.media.payload;
           const audioBuf = Buffer.from(audioB64, 'base64');
           dg.send(audioBuf);
          break;
        case 'stop':
        default:
          break;
      }
    } catch (e) {
      console.error('WS message parse error', e);
    }
  });

  ws.on('close', async () => {
    if (closed) return;
    closed = true;
    try { dg.finish && dg.finish(); } catch {}
    try { clearInterval(keepAlive); } catch {}
    await sendSummaryEmail({ callId, transcript, lead });
  });

  return () => {
    if (closed) return;
    closed = true;
    try { dg.finish && dg.finish(); } catch {}
    try { clearInterval(keepAlive); } catch {}
  };
}

async function speakText(ws, text) {
  if (ws.readyState !== ws.OPEN) return;
  const openai = new (await import('openai')).OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const speech = await openai.audio.speech.create({
    model: 'gpt-4o-mini-tts',
    voice: process.env.OPENAI_TTS_VOICE || 'sage',
    input: text,
    format: 'mulaw',
    sample_rate: 8000
  });
  const reader = speech.body.getReader();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    const b64 = Buffer.from(value).toString('base64');
    ws.send(JSON.stringify({ event: 'media', media: { payload: b64 } }));
  }
}

async function safeClose(ws) {
  try { ws.send(JSON.stringify({ event: 'stop' })); } catch {}
  try { ws.close(); } catch {}
}

async function sendSummaryEmail({ callId, transcript, lead }) {
  const { buildSummaryText, successPassFail } = await import('./prompts.js');
  const fullText = transcript.map(t => `${t.from}: ${t.text}`).join('\n');
  const summary = await buildSummaryText(fullText, lead);
  const pass = await successPassFail(fullText, lead);
  const subject = `AI Receptionist — ${lead?.name || 'Unknown'} — ${pass ? 'PASS' : 'NEEDS REVIEW'} (${callId || ''})`;
  const html = `
  <h2>Call Summary (${pass ? 'PASS' : 'NEEDS REVIEW'})</h2>
  <pre style="white-space:pre-wrap">${summary}</pre>
  <hr/>
  <h3>Lead</h3>
  <pre style="white-space:pre-wrap">${JSON.stringify(lead, null, 2)}</pre>
  <hr/>
  <h3>Transcript</h3>
  <pre style="white-space:pre-wrap">${fullText}</pre>
  `;
  await sendEmail({ subject, html });
}
