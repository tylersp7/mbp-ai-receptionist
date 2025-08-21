import { Deepgram } from '@deepgram/sdk';
import { OpenAI } from 'openai';
import { makeLLM } from './llm.js';
import { sendEmail } from './sendEmailGmail.js';
import { sendSMS } from './sms.js';

const deepgram = new Deepgram(process.env.DEEPGRAM_API_KEY);
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

export function makeMediaSocket(ws) {
  let callId = null;
  let transcript = [];
  let lead = { name: null, email: null, company: null, volume: null, tool: null, phone: null, intent: null };
  let closed = false;

  // Open Deepgram streaming
  const dg = deepgram.listen.live({
    model: 'nova-3',
    punctuate: true,
    interim_results: true,
    encoding: 'mulaw',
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

  // Receive ASR → LLM
  dg.addListener('transcriptReceived', (dgMessage) => {
    const alt = dgMessage.channel?.alternatives?.[0];
    if (!alt) return;
    const text = alt.transcript?.trim();
    if (!text) return;
    const isFinal = dgMessage.is_final;
    transcript.push({ from: 'caller', text, final: isFinal });
    if (isFinal) llm.hear(text);
  });

  dg.addListener('error', (e) => console.error('Deepgram error', e));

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
          const audioB64 = json.media.payload;
          dg.send({ type: 'AddAudio', audio: audioB64 });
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
    try { dg.finish(); } catch {}
    await sendSummaryEmail({ callId, transcript, lead });
  });

  return () => {
    if (closed) return;
    closed = true;
    try { dg.finish(); } catch {}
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
