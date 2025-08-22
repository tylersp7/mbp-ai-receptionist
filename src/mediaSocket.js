// src/mediaSocket.js
import { createClient, LiveTranscriptionEvents } from '@deepgram/sdk';
import { makeLLM } from './llm.js';
import { sendEmail } from './sendEmailGmail.js';
import { sendSMS } from './sms.js';
import twilio from 'twilio';
import {
  enqueueSay,
  hasGreeted,
  setGreeted,
  convoRef,
  cancelSummary,
  scheduleSummary,
  wasSummarySent,
  markSummarySent,
  transcriptRef
} from './session.js';

const deepgram = createClient(process.env.DEEPGRAM_API_KEY);
const twilioClient = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);

// Tunables via env
const SUMMARY_GRACE_MS        = Number(process.env.SUMMARY_GRACE_MS        || 20000); // wait after WS close to email summary
const REPLY_IDLE_MS           = Number(process.env.REPLY_IDLE_MS           || 30000); // default idle window
const REPLY_IDLE_EMAIL_MS     = Number(process.env.REPLY_IDLE_EMAIL_MS     || 70000); // extra time for spelling emails
const REPLY_IDLE_QUESTION_MS  = Number(process.env.REPLY_IDLE_QUESTION_MS  || 45000); // longer time for any question

export function makeMediaSocket(ws) {
  let callId = null;
  let sTranscript = null; // shared (per CallSid) transcript array from session
  let lead = { name: null, email: null, company: null, phone: null, intent: null };
  let closed = false;
  let keepAlive;
  let callerNumber = null;
  let replyTimer = null; // per-call idle timer
  let ending = false;     // prevent duplicate finals / redirects

  // --- helpers that must close over replyTimer & speakText ---

  function clearReplyTimer() {
    try { if (replyTimer) clearTimeout(replyTimer); } catch {}
    replyTimer = null;
  }

  async function speakFinal(line) {
    if (ending) return;
    ending = true;
    clearReplyTimer();
    // record the final line in the transcript for the email
    if (sTranscript) sTranscript.push({ from: 'ai', text: line, final: true });    
    await speakText(line, { final: true });
  }

  function resetReplyTimer(ms = REPLY_IDLE_MS) {
    clearReplyTimer();
    if (ending) return;
    replyTimer = setTimeout(() => {
      speakFinal('Thanks for calling. We’ll follow up shortly. Goodbye.')
        .catch(e => console.error('[idle wrap-up] error', e));
    }, ms);
  }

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
      if (opts?.final) ending = true;
      // If we're already ending, ignore non-final speech to avoid 21220 errors / reordering
      if (ending && !opts?.final) {
        console.log('[onSay] drop non-final because ending=true');
        return;
      }
      // longer grace when we ask for emails (spelling takes time) or any question
      const askedForEmail = /email|e-mail|spell|@|gmail|yahoo|outlook|dot\s*com/i.test(text);
      const askedAQuestion = /\?\s*$/.test(text) || /^(what|which|when|how|who|where|may i|can i|could you)/i.test(text.trim());
      await speakText(text, opts);
      if (!opts?.final) {
        const ms = askedForEmail ? REPLY_IDLE_EMAIL_MS : (askedAQuestion ? REPLY_IDLE_QUESTION_MS : REPLY_IDLE_MS);
        resetReplyTimer(ms);
      }
    },
    onHangup: () => safeClose(ws),
    onLead: (fields) => {
      Object.assign(lead, fields);
      console.log('[Lead updated]', lead);
    },
    onSendSMS: async (to) => {
      const dest = to || callerNumber;
      if (!dest) { console.warn('[SMS] missing destination number'); return; }
      const url = process.env.BOOKING_URL || 'https://mybookkeepingpro.com/contact/';
      await sendSMS({ to: dest, body: `Thanks for calling My Bookkeeping Pro! Book a time here: ${url}` });
    }
  }, { convoRef: null /* set after we know callId */ });

  // Deepgram events
  dg.on(LiveTranscriptionEvents.Open, () => {
    console.log('Deepgram: open');
    keepAlive = setInterval(() => {
      try { if (dg.getReadyState && dg.getReadyState() === 1) dg.keepAlive(); } catch {}
    }, 8000);
  });

  dg.on(LiveTranscriptionEvents.Transcript, (msg) => {
    const alt = msg.channel?.alternatives?.[0];
    const text = alt?.transcript?.trim();
    if (!text) return;
    // The caller is speaking → pause the idle timer on ANY speech (interim or final)
    clearReplyTimer();
    if (msg.speech_final) {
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
        case 'start': {
          callId = json.start?.callSid;
          callerNumber = json.start?.customParameters?.from || callerNumber;
          if (callerNumber && !lead.phone) lead.phone = callerNumber; // default phone
          console.log('[Twilio start]', callId);

          // bind shared arrays now that we have callId
          if (!sTranscript) sTranscript = transcriptRef(callId);

          // bind shared convo once
          if (!llm._bound) {
            llm._bound = true;
            const sConvo = convoRef(callId);
            if (llm.__setConvo) llm.__setConvo(sConvo);
          }

          // cancel any pending summary (we're reconnecting) and idle
          cancelSummary(callId);
          clearReplyTimer();
          // Do NOT force ending=false here; if we are ending, let it complete

          if (!hasGreeted(callId)) {
            setGreeted(callId);
            await llm.start(); // speak + record the greeting in convo
          } else {
            console.log('[Resume] stream re-opened; no greeting');
          }
          break;
        }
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

    // Allow time for Twilio to reconnect for the next turn; then send once
    if (callId && !wasSummarySent(callId)) {
      scheduleSummary(callId, async () => {
        try {
          await sendSummaryEmail({ callId, transcript: sTranscript || [], lead });
          markSummarySent(callId);
        } catch (e) {
          console.error('[sendSummaryEmail] deferred error', e);
        }
      }, SUMMARY_GRACE_MS);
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

async function safeClose(ws) {
  try { ws.send(JSON.stringify({ event: 'stop' })); } catch {}
  try { ws.close(); } catch {}
}

async function sendSummaryEmail({ callId, transcript, lead }) {
  const { buildSummaryText, successPassFail } = await import('./prompts.js');
  const fullText = (transcript || []).map(t => `${t.from}: ${t.text}`).join('\n');
  const summary = fullText.trim()
    ? await buildSummaryText(fullText, lead)
    : 'No transcript available. Caller may have disconnected early or transcription failed.';
  const pass = fullText.trim() ? await successPassFail(fullText, lead) : false;
  const subject = `[AI Receptionist] ${lead?.name || 'No Name'} – ${lead?.intent || 'No Intent'} – ${pass ? 'PASS' : 'NEEDS REVIEW'} (${callId || ''})`;
  const html = `
  <h2>Call Summary (${pass ? 'PASS' : 'NEEDS REVIEW'})</h2>
  <p>${summary.replace(/\n/g, '<br/>')}</p>
  <hr/>
  <h3>Lead Info</h3>
  <ul>
    <li><strong>Name:</strong> ${lead.name || '—'}</li>
    <li><strong>Email:</strong> ${lead.email || '—'}</li>
    <li><strong>Company:</strong> ${lead.company || '—'}</li>
    <li><strong>Phone:</strong> ${lead.phone || '—'}</li>
    <li><strong>Intent:</strong> ${lead.intent || '—'}</li>
  </ul>
  <hr/>
  <h3>Transcript</h3>
  <pre style="white-space:pre-wrap">${fullText}</pre>
  `;
  await sendEmail({ subject, html });
}
