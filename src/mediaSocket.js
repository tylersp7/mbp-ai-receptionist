import { createClient, LiveTranscriptionEvents } from '@deepgram/sdk';
import { makeLLM } from './llm.js';
import { sendEmail } from './sendEmailGmail.js';
import { sendSMS } from './sms.js';
import twilio from 'twilio';
import { enqueueSay, hasGreeted, setGreeted, convoRef, cancelSummary, scheduleSummary, wasSummarySent, markSummarySent, transcriptRef } from './session.js';

const deepgram = createClient(process.env.DEEPGRAM_API_KEY);
const twilioClient = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
const SUMMARY_GRACE_MS = Number(process.env.SUMMARY_GRACE_MS || 20000);  // email after last WS closes
const REPLY_IDLE_MS   = Number(process.env.REPLY_IDLE_MS   || 15000);   // wrap-up if caller is silent


export function makeMediaSocket(ws) {
  let callId = null;
  let sTranscript = null;      // shared transcript (per CallSid)
  let lead = { name: null, email: null, company: null, volume: null, tool: null, phone: null, intent: null };
  let closed = false;
  let keepAlive;  // Deepgram v3: keep-alive during long silences
  let callerNumber = null;
  let replyTimer = null;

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
    onSay: async (text, opts) => {
      if (sTranscript) sTranscript.push({ from: 'ai', text });
      await speakText(text, opts);
      // Start/reset "awaiting reply" timer after we speak
      resetReplyTimer();      
    },
    onHangup: () => safeClose(ws),
    onLead: (fields) => Object.assign(lead, fields),
    onSendSMS: async (to) => {
      const dest = to || callerNumber;
      if (!dest) { console.warn('[SMS] missing destination number'); return; }
      const url = process.env.BOOKING_URL || 'https://mybookkeepingpro.com/contact/';
      await sendSMS({ to: dest, body: `Thanks for calling My Bookkeeping Pro! Book a time here: ${url}` });
    }
  }, { convoRef: null /* set after we know callId */ });

  // Speak by redirecting the live call to TwiML /twilio/say (turn-based)
  async function speakText(text, opts = {}) {
    if (!callId) {
      console.warn('[speakText] missing callId; skipping redirect');
      return;
    }
    enqueueSay(callId, text);
    try {
      await twilioClient.calls(callId).update({
        method: 'POST',
        url: `${process.env.PUBLIC_BASE_URL}/twilio/say?sid=${encodeURIComponent(callId)}${opts.final ? '&final=1' : ''}`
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
    if (msg.speech_final) {
      // Caller replied → cancel idle wrap-up
      clearReplyTimer();      
      if (sTranscript) sTranscript.push({ from: 'caller', text, final: true });
      llm.hear(text);
    }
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
        callerNumber = json.start?.customParameters?.from || callerNumber;
        if (callerNumber && !lead.phone) lead.phone = callerNumber;  // default phone
        console.log('[Twilio start]', callId);
        // bind shared arrays now that we have callId
        if (!sTranscript) sTranscript = transcriptRef(callId);        
        // bind shared convo now that we have callId
        if (!llm._bound) {
          llm._bound = true;
          // swap llm convo reference to shared session array
          // (llm uses the array we pass; we replace its internal reference)
          const sConvo = convoRef(callId);
          if (llm.__setConvo) llm.__setConvo(sConvo);
        }
        // cancel any pending summary (we're reconnecting)
        cancelSummary(callId);
        clearReplyTimer(); // don't auto-wrap while we're reconnecting
        if (!hasGreeted(callId)) {
          setGreeted(callId);
          await llm.start();      // speak + record the greeting in convo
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
    // allow a few seconds to see if Twilio reconnects; then send once
    if (callId && !wasSummarySent(callId)) {
      scheduleSummary(callId, async () => {
        try {
          await sendSummaryEmail({ callId, transcript: sTranscript || [], lead });
          markSummarySent(callId);
        } catch (e) {
          console.error('[sendSummaryEmail] deferred error', e);
        }
      }, Number(process.env.SUMMARY_GRACE_MS || 20000));
    }
  });

  // Return cleanup fn for server.js
  return () => {
    if (closed) return;
    closed = true;
    try { dg.finish && dg.finish(); } catch {}
    try { clearInterval(keepAlive); } catch {}
  };
}

function clearReplyTimer() {
  // safe even if null
  try { clearTimeout(replyTimer); } catch {}
  replyTimer = null;
}

function resetReplyTimer() {
  clearReplyTimer();
  replyTimer = setTimeout(async () => {
    // No caller speech after REPLY_IDLE_MS → polite close and hang up
    try {
      await speakFinal('Thanks for calling. We’ll follow up shortly. Goodbye.');
    } catch (e) {
      console.error('[idle wrap-up] error', e);
    }
  }, REPLY_IDLE_MS);
}

async function safeClose(ws) {
  try { ws.send(JSON.stringify({ event: 'stop' })); } catch {}
  try { ws.close(); } catch {}
}

async function sendSummaryEmail({ callId, transcript, lead }) {
  const { buildSummaryText, successPassFail } = await import('./prompts.js');
  const fullText = (transcript || []).map(t => `${t.from}: ${t.text}`).join('\n');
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

// helper: speak and hang up in one step
async function speakFinal(line) {
  // delegate to speakText with final flag, but ensure it exists in current closure
  // (Render uses a single module instance, so speakText is in scope above)
  return speakText(line, { final: true });
}