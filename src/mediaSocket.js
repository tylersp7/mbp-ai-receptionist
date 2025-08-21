import { createClient, LiveTranscriptionEvents } from '@deepgram/sdk';
import { makeLLM } from './llm.js';
import { sendEmail } from './sendEmailGmail.js';
import { sendSMS } from './sms.js';
import twilio from 'twilio';
import { enqueueSay, hasGreeted, setGreeted } from './session.js';

const deepgram = createClient(process.env.DEEPGRAM_API_KEY);
const twilioClient = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);

export function makeMediaSocket(ws) {
  let callId = null;
  let transcript = [];
  let lead = { name: null, email: null, company: null, volume: null, tool: null, phone: null, intent: null };
  let closed = false;
  let keepAlive;  // Deepgram v3: keep-alive during long silences

  // Open Deepgram live transcription (v3)
  const dg = deepgram.listen.live({
    model: 'nova-3',
    punctuate: true,
    interim_results: true,
    encoding: 'mulaw',      // Twilio sends μ-law 8kHz
    sample_rate: 8000
  });

  // LLM brain
  const llm = makeLLM({
    onSay: async (text) => await speakText(text),
    onHangup: () => safeClose(ws),
    onLead: (fields) => Object.assign(lead, fields),
    onSendSMS: async (to) => {
      if (!to) return;
      const url = process.env.BOOKING_URL || 'https://mybookkeepingpro.com/contact/';
      await sendSMS({ to, body: `Thanks for calling My Bookkeeping Pro! Book a time here: ${url}` });
    }
  });

  // Speak by redirecting the live call to TwiML /twilio/say (turn-based)
  async function speakText(text) {
    if (!callId) {
      console.warn('[speakText] missing callId; skipping redirect');
      return;
    }
    enqueueSay(callId, text);
    try {
      await twilioClient.calls(callId).update({
        method: 'POST',
        url: `${process.env.PUBLIC_BASE_URL}/twilio/say?sid=${encodeURIComponent(callId)}`
      });
      console.log('[Twilio redirect] queued phrase and redirected', callId);
    } catch (e) {
      console.error('Twilio redirect error', e);
    }
  }

  // Deepgram v3 events
  dg.on(LiveTranscriptionEvents.Open, () => {
    console.log('Deepgram: open');
    keepAlive = setInterval(() => {
      try {
        if (dg.getReadyState && dg.getReadyState() === 1) dg.keepAlive();
      } catch {}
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
  dg.on(LiveTranscriptionEvents.Close, () => { try { clearInterval(keepAlive); } catch {} });

  // Twilio WS frames
  ws.on('message', async (msg) => {
    try {
      const json = JSON.parse(msg.toString());
      switch (json.event) {
        case 'start':
          callId = json.start?.callSid;
          console.log('[Twilio start]', callId);
          // Greet only once per call, not on every stream reconnect
          if (!hasGreeted(callId)) {
            setGreeted(callId);
            await speakText('Hello, thank you for calling My Bookkeeping Pro dot com. I’m Morgan. May I have your name, please?');
          } else {
            console.log('[Resume] stream re-opened; no greeting');
          }
          break;
        case 'media': {
          // Base64 μ-law@8kHz → raw bytes to Deepgram v3
          const audioB64 = json.media.payload;
          const audioBuf = Buffer.from(audioB64, 'base64');
          dg.send(audioBuf);
          break;
        }
        case 'stop':
        default:
          break;
      }
    } catch (e) {
      console.error('WS message parse error', e);
    }
  });

  ws.on('error', (e) => console.error('[WS ERROR]', e));

  ws.on('close', async () => {
    if (closed) return;
    closed = true;
    try { dg.finish && dg.finish(); } catch {}
    try { clearInterval(keepAlive); } catch {}
    await sendSummaryEmail({ callId, transcript, lead });
  });

  // Return cleanup fn for server.js
  return () => {
    if (closed) return;
    closed = true;
    try { dg.finish && dg.finish(); } catch {}
    try { clearInterval(keepAlive); } catch {}
  };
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
