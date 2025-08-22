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
const CONFIRM_DEBOUNCE_MS     = Number(process.env.CONFIRM_DEBOUNCE_MS     || 3000);  // suppress opposite answers inside window

export function makeMediaSocket(ws) {
  let callId = null;
  let sTranscript = null; // shared (per CallSid) transcript array from session
  let lead = { name: null, email: null, company: null, phone: null, intent: null };
  let closed = false;
  let keepAlive;
  let callerNumber = null;
  let replyTimer = null; // per-call idle timer
  let ending = false;     // prevent duplicate finals / redirects
  let finalRecorded = false; // ensure we only record/say one final line
  // track short confirmation windows (e.g., “That’s X, correct?”)
  const confirm = { active: false, since: 0, first: null };
  // de-dupe AI says that are enqueued twice within a small window (reconnect/race)
  let lastAISay = { text: '', at: 0 };

  // --- helpers that must close over replyTimer & speakText ---

  function clearReplyTimer() {
    try { if (replyTimer) clearTimeout(replyTimer); } catch {}
    replyTimer = null;
  }

  async function speakFinal(line) {
    if (ending || finalRecorded) return;
    ending = true;
    clearReplyTimer();
    finalRecorded = true;
    await speakText(line, { final: true }); // transcript push happens on success inside speakText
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
  // Returns true if Twilio accepted the redirect; false otherwise.
  async function speakText(text, opts = {}) {
    if (!callId) {
      console.warn('[speakText] missing callId; skipping redirect');
      return false;
    }

    // de-dupe: if same text within 2 seconds, skip
    const now = Date.now();
    if (text === lastAISay.text && (now - lastAISay.at) < 2000) {
      console.log('[speakText] skip duplicate within 2s:', text);
      return true;
    }
    lastAISay = { text, at: now };

    enqueueSay(callId, text);
    try {
      await twilioClient.calls(callId).update({
        method: 'POST',
        url: `${process.env.PUBLIC_BASE_URL}/twilio/say?sid=${encodeURIComponent(callId)}${opts.final ? '&final=1' : ''}`
      });
      console.log('[Twilio redirect] queued phrase and redirected', callId);
      // Only now that Twilio accepted the redirect, record the AI line in transcript
      if (sTranscript) sTranscript.push({ from: 'ai', text, final: !!opts.final });
      if (opts.final) { ending = true; finalRecorded = true; }
      return true;
    } catch (e) {
      console.error('Twilio redirect error', e);
      // If Twilio says the call is not in progress (21220), treat as ended
      if (e && e.code === 21220) {
        ending = true;
        finalRecorded = true;
      }
      return false;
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
      // detect confirmation questions to open a short debounce window
      const isConfirmQ = /\b(correct\??|right\??)\s*$/i.test(text)
        && /@|email|e-?mail|spell|dot\s*com|gmail|outlook|yahoo/i.test(text);
      if (isConfirmQ) { confirm.active = true; confirm.since = Date.now(); confirm.first = null; }

      if (opts?.final) { ending = true; }
      if (ending && !opts?.final) { console.log('[onSay] drop non-final because ending=true'); return; }

      // longer grace when we ask for emails (spelling takes time) or any question
      const askedForEmail = /email|e-mail|spell|@|gmail|yahoo|outlook|dot\s*com/i.test(text);
      const askedAQuestion = /\?\s*$/.test(text) || /^(what|which|when|how|who|where|may i|can i|could you)/i.test(text.trim());
      const ok = await speakText(text, opts);
      if (!ok) return; // if redirect failed, don’t start timers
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
      // If we're inside a confirmation window, suppress a second, contradictory yes/no within a short window
      if (confirm.active) {
        const now = Date.now();
        const t = text.toLowerCase();
        const isYes = /^(yes|yep|yeah|correct|right|that'?s right)\.?$/.test(t);
        const isNo  = /^(no|nope|not (correct|right))\.?$/.test(t);
        if (isYes || isNo) {
          if (confirm.first == null) {
            confirm.first = isYes ? 'yes' : 'no';
            // let it through
          } else if (now - confirm.since <= CONFIRM_DEBOUNCE_MS && confirm.first !== (isYes ? 'yes' : 'no')) {
            console.log('[confirm] ignore contradictory answer inside debounce window:', text);
            // record what was heard but don't pass to LLM
            if (sTranscript) sTranscript.push({ from: 'caller', text, final: true });
            return;
          } else {
            // window expired or same answer — close window
            confirm.active = false;
          }
        } else if (now - confirm.since > CONFIRM_DEBOUNCE_MS) {
          confirm.active = false; // timeout: stop debouncing
        }
      }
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
          // keep ending/finalRecorded as-is if we’re mid-final; otherwise reset confirm window
          confirm.active = false; confirm.first = null; confirm.since = 0;

          if (!hasGreeted(callId)) {
            setGreeted(callId);
            await llm.start(); // speak after stream is open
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
