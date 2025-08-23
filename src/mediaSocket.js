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
  transcriptRef,
  getLeadData,
  updateLeadData,
  getCallerNumber,
  setCallerNumber,
  isBookingDelivered,
  markBookingDelivered
} from './session.js';
import { sanitize } from './utils/sanitizer.js';
import { withRetry, retryConfigs } from './utils/retryHandler.js';

const deepgram = createClient(process.env.DEEPGRAM_API_KEY);
const twilioClient = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);

// Timer configurations - increased timeouts to prevent premature disconnection
const SUMMARY_GRACE_MS = Number(process.env.SUMMARY_GRACE_MS || 20000);
const REPLY_IDLE_MS = Number(process.env.REPLY_IDLE_MS || 60000); // Increased from 30s to 60s
const REPLY_IDLE_EMAIL_MS = Number(process.env.REPLY_IDLE_EMAIL_MS || 90000); // Increased from 70s to 90s
const REPLY_IDLE_QUESTION_MS = Number(process.env.REPLY_IDLE_QUESTION_MS || 75000); // Increased from 45s to 75s
const CONFIRM_DEBOUNCE_MS = Number(process.env.CONFIRM_DEBOUNCE_MS || 3000);
const SPEECH_END_DELAY_MS = Number(process.env.SPEECH_END_DELAY_MS || 500); // Reduced delay for faster response
const MIN_UTTERANCE_LENGTH = Number(process.env.MIN_UTTERANCE_LENGTH || 3); // Minimum length for processing
const PROCESS_PARTIAL_AFTER_MS = Number(process.env.PROCESS_PARTIAL_AFTER_MS || 1500); // Process long partials

export function makeMediaSocket(ws) {
  let callId = null;
  let sTranscript = null;
  let closed = false;
  let keepAlive;
  let replyTimer = null;
  let isCallEnding = false;
  // Track short confirmation windows for email confirmations
  const confirm = { active: false, since: 0, first: null };
  // De-dupe AI says to prevent repetition
  let lastAISay = { text: '', at: 0 };
  // Track interim transcripts for end-of-speech detection
  let interimBuffer = '';
  let speechEndTimer = null;
  let lastInterimProcessed = '';
  let partialProcessTimer = null;
  let lastPartialTimestamp = 0;
  let consecutiveSilence = 0;

  function clearReplyTimer() {
    try { if (replyTimer) clearTimeout(replyTimer); } catch {}
    replyTimer = null;
    console.log('[Timer] cleared reply timer');
  }

  function clearSpeechEndTimer() {
    try { if (speechEndTimer) clearTimeout(speechEndTimer); } catch {}
    speechEndTimer = null;
  }

  function clearPartialTimer() {
    try { if (partialProcessTimer) clearTimeout(partialProcessTimer); } catch {}
    partialProcessTimer = null;
  }

  // Helper to check if text looks like a complete thought
  function looksComplete(text) {
    if (!text || text.length < MIN_UTTERANCE_LENGTH) return false;
    const trimmed = text.trim();
    
    // Quick responses and confirmations
    if (/^(yes|no|yeah|yep|nope|okay|ok|sure|thanks|thank you|hello|hi|bye|goodbye|correct|right|wrong)$/i.test(trimmed)) {
      return true;
    }
    
    // Check for sentence-ending punctuation
    if (/[.!?]$/.test(trimmed)) return true;
    
    // Common complete phrases without punctuation
    if (/\b(yes|no|yeah|yep|nope|okay|ok|sure|thanks|thank you|that's? (right|correct|it|all)|I (see|understand|agree)|sounds good)$/i.test(trimmed)) {
      return true;
    }
    
    // Questions that might not have question marks
    if (/^(what|which|when|how|who|where|why|can|could|would|should|may|is|are|do|does)\b/i.test(trimmed) && trimmed.split(' ').length >= 3) {
      return true;
    }
    
    return false;
  }

  // Helper to check if we should process partial transcript
  function shouldProcessPartial(text, timestamp) {
    if (!text || text.length < MIN_UTTERANCE_LENGTH) return false;
    
    // Process if it's been a while since we started receiving this partial
    const timeSinceStart = timestamp - lastPartialTimestamp;
    if (timeSinceStart > PROCESS_PARTIAL_AFTER_MS && text.split(' ').length >= 5) {
      return true;
    }
    
    return false;
  }

  async function speakFinal(line) {
    if (isCallEnding) return;
    console.log('[Final] triggering final message:', line);
    isCallEnding = true;
    clearReplyTimer();
    clearSpeechEndTimer();
    clearPartialTimer();
    await speakText(line, { final: true });
  }

  function resetReplyTimer(ms = REPLY_IDLE_MS) {
    clearReplyTimer();
    if (isCallEnding) {
      console.log('[Timer] not setting timer - call is ending');
      return;
    }
    
    console.log(`[Timer] setting reply timer for ${ms}ms`);
    
    replyTimer = setTimeout(() => {
      console.log('[Timer] timeout triggered - no response received');
      speakFinal('Thanks for calling. We\'ll follow up shortly. Goodbye.')
        .catch(e => console.error('[idle wrap-up] error', e));
    }, ms);
  }

  // Clear timer when we detect ANY speech activity (interim or final)
  function handleSpeechActivity(source = 'unknown') {
    if (replyTimer) {
      console.log(`[Speech] detected activity from ${source}, clearing timer`);
      clearReplyTimer();
    }
    // Also clear any pending speech processing timers
    clearSpeechEndTimer();
    clearPartialTimer();
  }

  async function speakText(text, opts = {}) {
    if (!callId) {
      console.warn('[speakText] missing callId; skipping redirect');
      return false;
    }

    // De-dupe logic
    const now = Date.now();
    if (text === lastAISay.text && (now - lastAISay.at) < 2000) {
      console.log('[speakText] skip duplicate within 2s:', text);
      return true;
    }
    lastAISay = { text, at: now };

    // Clear any existing timer BEFORE making the Twilio call
    clearReplyTimer();

    enqueueSay(callId, text);
    
    try {
      await withRetry(
        () => twilioClient.calls(callId).update({
          method: 'POST',
          url: `${process.env.PUBLIC_BASE_URL}/twilio/say?sid=${encodeURIComponent(callId)}${opts.final ? '&final=1' : ''}`
        }),
        retryConfigs.twilio
      );
      
      console.log('[Twilio redirect] queued phrase and redirected:', text);
      
      // Record in transcript
      if (sTranscript) sTranscript.push({ from: 'ai', text, final: !!opts.final });
      
      if (opts.final) { 
        isCallEnding = true;
        return true;
      }

      // Set new timer AFTER successful redirect (only if not final)
      if (!opts.final) {
        // Detect what type of question/statement was asked to set appropriate timeout
        const askedForName = /\b(name|who.*calling|may i ask who)\b/i.test(text);
        const askedForEmail = /email|e-mail|spell|@|gmail|yahoo|outlook|dot\s*com/i.test(text);
        const askedAQuestion = /\?\s*$/.test(text) || /^(what|which|when|how|who|where|may i|can i|could you|would you|could i|is|are|do|does)/i.test(text.trim());
        const expectingShortAnswer = /\b(yes or no|correct|right|spell|your (name|email|phone|company))\b/i.test(text);
        
        let ms = REPLY_IDLE_MS;
        // Name and email questions need longer timeouts to prevent pausing
        if (askedForName) {
          ms = REPLY_IDLE_EMAIL_MS; // Give more time for name responses
        } else if (askedForEmail) {
          ms = REPLY_IDLE_EMAIL_MS;
        } else if (expectingShortAnswer) {
          ms = REPLY_IDLE_QUESTION_MS;
        } else if (askedAQuestion) {
          ms = REPLY_IDLE_QUESTION_MS;
        }
        
        console.log(`[Timer] Setting ${ms}ms timer for ${askedForName ? 'name' : askedForEmail ? 'email' : expectingShortAnswer ? 'short answer' : askedAQuestion ? 'question' : 'statement'}`);
        resetReplyTimer(ms);
      }
      
      return true;
    } catch (e) {
      console.error('Twilio redirect error', e);
      if (e && e.code === 21220) {
        isCallEnding = true;
      }
      return false;
    }
  }

  // Open Deepgram live transcription with VAD
  const dg = deepgram.listen.live({
    model: 'nova-3',
    punctuate: true,
    interim_results: true,
    encoding: 'mulaw',
    sample_rate: 8000,
    vad_events: true,  // Enable voice activity detection
    endpointing: 300,  // Faster endpointing for quicker responses
    utterance_end_ms: 1000  // Detect end of utterance after 1 second of silence
  });

  // LLM brain
  const llm = makeLLM({
    onSay: async (text, opts) => {
      // Detect email confirmation questions
      const isEmailConfirmation = /\b(correct\??|right\??)\s*$/i.test(text) &&
        /@|email|e-?mail|spell|dot\s*com|gmail|outlook|yahoo/i.test(text);
      if (isEmailConfirmation) { 
        confirm.active = true; 
        confirm.since = Date.now(); 
        confirm.first = null; 
      }

      if (opts?.final) { isCallEnding = true; }
      if (isCallEnding && !opts?.final) { 
        console.log('[onSay] drop non-final because call is ending'); 
        return; 
      }

      await speakText(text, opts);
    },
    onHangup: async () => {
      console.log('[Hangup] Attempting to end call:', callId);
      // First, close the WebSocket connection
      safeClose(ws);
      // Then, terminate the actual Twilio call
      if (callId) {
        try {
          await twilioClient.calls(callId).update({ status: 'completed' });
          console.log('[Hangup] Call terminated via Twilio API');
        } catch (e) {
          console.error('[Hangup] Error terminating call:', e);
        }
      }
    },
    onLead: (fields) => {
      if (!callId) return;
      console.log('[Debug] onLead received fields:', fields);
      
      // Sanitize lead data before storing
      const sanitizedFields = {};
      if (fields.name) sanitizedFields.name = sanitize.name(fields.name);
      if (fields.email) sanitizedFields.email = sanitize.email(fields.email);
      if (fields.company) sanitizedFields.company = sanitize.company(fields.company);
      if (fields.phone) sanitizedFields.phone = sanitize.phone(fields.phone);
      if (fields.intent) sanitizedFields.intent = sanitize.intent(fields.intent);
      
      const currentLead = getLeadData(callId);
      console.log('[Debug] current lead before update:', { ...currentLead });
      const updatedLead = updateLeadData(callId, sanitizedFields);
      console.log('[Lead updated]', updatedLead);
    },
    onSendSMS: async (to) => {
      const callerNumber = callId ? getCallerNumber(callId) : null;
      const dest = to || callerNumber;
      if (!dest) { 
        console.warn('[SMS] missing destination number, caller:', callerNumber);
        console.warn('[SMS] fallback - could send email instead or skip SMS'); 
        return; 
      }
      // Validate it's actually a phone number, not an email
      if (!dest.startsWith('+') && !/^\d{10,15}$/.test(dest.replace(/\D/g, ''))) {
        console.warn('[SMS] invalid phone number format:', dest);
        return;
      }
      console.log('[SMS] sending to:', dest);
      const url = process.env.BOOKING_URL || 'https://mybookkeepingpro.com/contact/';
      await sendSMS({ to: dest, body: `Thanks for calling My Bookkeeping Pro! Book a time here: ${url}` });
    }
  }, { 
    convoRef: null,
    getCallerNumber: () => callId ? getCallerNumber(callId) : null,
    getLeadData: () => callId ? getLeadData(callId) : { name: null, email: null, company: null, phone: null, intent: null },
    isBookingDelivered: () => callId ? isBookingDelivered(callId) : false,
    markBookingDelivered: () => callId && markBookingDelivered(callId)
  });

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
    
    // Clear timer on ANY transcript activity, even empty ones (user is trying to speak)
    if (msg.channel?.alternatives?.[0]) {
      const source = msg.speech_final ? 'final_transcript' : 'interim_transcript';
      handleSpeechActivity(source);
    }
    
    if (!text) {
      // Even if text is empty, log that we received a transcript event
      console.log('[Transcript] received empty', msg.speech_final ? 'final' : 'interim', 'transcript');
      return;
    }

    if (msg.speech_final) {
      console.log('[Transcript] final:', text);
      
      // Clear interim buffer since we got the final version
      interimBuffer = '';
      lastInterimProcessed = '';
      clearSpeechEndTimer();
      clearPartialTimer();
      consecutiveSilence = 0;
      lastPartialTimestamp = 0;
      
      // Extra safety: clear timer again on final transcript
      handleSpeechActivity('final_confirmed');
      
      // Handle confirmation debouncing
      if (confirm.active) {
        const now = Date.now();
        const t = text.toLowerCase();
        const isYes = /^(yes|yep|yeah|correct|right|that'?s right)\.?$/.test(t);
        const isNo  = /^(no|nope|not (correct|right))\.?$/.test(t);
        
        if (isYes || isNo) {
          if (confirm.first == null) {
            confirm.first = isYes ? 'yes' : 'no';
          } else if (now - confirm.since <= CONFIRM_DEBOUNCE_MS && confirm.first !== (isYes ? 'yes' : 'no')) {
            console.log('[confirm] ignore contradictory answer:', text);
            if (sTranscript) sTranscript.push({ from: 'caller', text, final: true });
            return;
          } else {
            confirm.active = false;
          }
        } else if (now - confirm.since > CONFIRM_DEBOUNCE_MS) {
          confirm.active = false;
        }
      }
      
      if (sTranscript) sTranscript.push({ from: 'caller', text, final: true });
      llm.hear(text);
    } else {
      console.log('[Transcript] interim:', text);
      
      // Track when we first see a new partial
      if (!interimBuffer || text.length > interimBuffer.length) {
        if (!interimBuffer) lastPartialTimestamp = Date.now();
        interimBuffer = text;
        consecutiveSilence = 0;
      } else if (text === interimBuffer) {
        // Same partial, might indicate pause
        consecutiveSilence++;
      }
      
      const now = Date.now();
      
      // Process quickly for short complete thoughts
      if (looksComplete(text) && text !== lastInterimProcessed) {
        clearSpeechEndTimer();
        clearPartialTimer();
        
        // Shorter delay for obvious complete thoughts
        const delay = text.split(' ').length <= 3 ? 300 : SPEECH_END_DELAY_MS;
        
        speechEndTimer = setTimeout(() => {
          if (interimBuffer && interimBuffer !== lastInterimProcessed) {
            console.log('[Transcript] Processing complete thought:', interimBuffer);
            lastInterimProcessed = interimBuffer;
            
            if (sTranscript) sTranscript.push({ from: 'caller', text: interimBuffer, final: true });
            llm.hear(interimBuffer);
            
            interimBuffer = '';
            lastPartialTimestamp = 0;
            consecutiveSilence = 0;
          }
        }, delay);
      }
      // Process long partials that haven't completed
      else if (shouldProcessPartial(text, now) && text !== lastInterimProcessed) {
        clearPartialTimer();
        
        partialProcessTimer = setTimeout(() => {
          if (interimBuffer && interimBuffer !== lastInterimProcessed && interimBuffer.split(' ').length >= 5) {
            console.log('[Transcript] Processing long partial:', interimBuffer);
            lastInterimProcessed = interimBuffer;
            
            if (sTranscript) sTranscript.push({ from: 'caller', text: interimBuffer, final: true });
            llm.hear(interimBuffer);
            
            interimBuffer = '';
            lastPartialTimestamp = 0;
            consecutiveSilence = 0;
          }
        }, 800);
      }
    }
  });

  // Handle speech started event to clear timer immediately when user begins speaking
  dg.on(LiveTranscriptionEvents.SpeechStarted, () => {
    console.log('[Deepgram] Speech started detected');
    handleSpeechActivity('speech_started');
    consecutiveSilence = 0;
    // Reset interim processing state
    interimBuffer = '';
    lastPartialTimestamp = Date.now();
  });

  // Handle utterance end event for faster response
  dg.on(LiveTranscriptionEvents.UtteranceEnd, () => {
    console.log('[Deepgram] Utterance end detected');
    
    // Process any pending interim buffer immediately
    if (interimBuffer && interimBuffer !== lastInterimProcessed) {
      console.log('[Transcript] Processing on utterance end:', interimBuffer);
      lastInterimProcessed = interimBuffer;
      
      if (sTranscript) sTranscript.push({ from: 'caller', text: interimBuffer, final: true });
      llm.hear(interimBuffer);
      
      interimBuffer = '';
      lastPartialTimestamp = 0;
      clearSpeechEndTimer();
      clearPartialTimer();
    }
  });

  dg.on(LiveTranscriptionEvents.Error, (e) => console.error('Deepgram error', e));
  dg.on(LiveTranscriptionEvents.Close, () => { 
    try { clearInterval(keepAlive); } catch {} 
  });

  // Twilio WS frames
  ws.on('message', async (msg) => {
    try {
      const json = JSON.parse(msg.toString());
      switch (json.event) {
        case 'start': {
          callId = json.start?.callSid;
          // Capture phone number from first connection, persist it  
          const incomingPhone = json.start?.customParameters?.from;
          if (incomingPhone && callId) {
            const sanitizedPhone = sanitize.phone(incomingPhone);
            if (sanitizedPhone) {
              const storedNumber = setCallerNumber(callId, sanitizedPhone);
              console.log('[Phone] captured caller number:', storedNumber);
              // Store phone number in lead data if not already set
              const currentLead = getLeadData(callId);
              if (!currentLead.phone) {
                updateLeadData(callId, { phone: storedNumber });
                console.log('[Phone] stored in lead data:', storedNumber);
              }
            }
          }
          const callerNumber = callId ? getCallerNumber(callId) : null;
          console.log('[Twilio start]', callId, 'from:', callerNumber);

          // Bind shared arrays
          if (!sTranscript) sTranscript = transcriptRef(callId);

          // Bind shared convo
          if (!llm._bound) {
            llm._bound = true;
            const sConvo = convoRef(callId);
            if (llm.__setConvo) llm.__setConvo(sConvo);
          }

          // Cancel pending summary and clear timers
          cancelSummary(callId);
          clearReplyTimer();
          
          // Reset confirm window unless call is ending
          if (!isCallEnding) {
            confirm.active = false; 
            confirm.first = null; 
            confirm.since = 0;
          }

          if (!hasGreeted(callId)) {
            setGreeted(callId);
            await llm.start();
          } else {
            console.log('[Resume] stream re-opened; no greeting');
          }
          break;
        }
        case 'media': {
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
    console.log('[WS] closing, cleaning up timers');
    clearReplyTimer();
    clearSpeechEndTimer();
    clearPartialTimer();
    try { if (dg.getReadyState && dg.getReadyState() === 1) dg.requestClose(); } catch {}
    try { clearInterval(keepAlive); } catch {}

    if (callId && !wasSummarySent(callId)) {
      // Get current lead data from session
      const leadSnapshot = { ...getLeadData(callId) };
      console.log('[Debug] Creating lead snapshot for email:', leadSnapshot);
      scheduleSummary(callId, async () => {
        try {
          await sendSummaryEmail({ callId, transcript: sTranscript || [], lead: leadSnapshot });
          markSummarySent(callId);
        } catch (e) {
          console.error('[sendSummaryEmail] deferred error', e);
        }
      }, SUMMARY_GRACE_MS);
    }
  });

  return () => {
    if (closed) return;
    closed = true;
    console.log('[Cleanup] manual cleanup called');
    clearReplyTimer();
    try { if (dg.getReadyState && dg.getReadyState() === 1) dg.requestClose(); } catch {}
    try { clearInterval(keepAlive); } catch {}
  };
}

async function safeClose(ws) {
  try { ws.send(JSON.stringify({ event: 'stop' })); } catch {}
  try { ws.close(); } catch {}
}

async function sendSummaryEmail({ callId, transcript, lead }) {
  console.log('[Email] lead data:', JSON.stringify(lead, null, 2));
  const { buildSummaryText, successPassFail } = await import('./prompts.js');
  const fullText = sanitize.transcript((transcript || []).map(t => `${t.from}: ${t.text}`).join('\n'));
  const summary = fullText.trim()
    ? await buildSummaryText(fullText, lead)
    : 'No transcript available. Caller may have disconnected early or transcription failed.';
  const pass = fullText.trim() ? await successPassFail(fullText, lead) : false;
  
  // Escape HTML in lead data to prevent injection
  const escapeHtml = (str) => String(str || '—')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
  
  const subject = `[AI Receptionist] ${lead?.name || 'No Name'} – ${lead?.intent || 'No Intent'} – ${pass ? 'PASS' : 'NEEDS REVIEW'} (${callId || ''})`;
  const html = `
  <h2>Call Summary (${pass ? 'PASS' : 'NEEDS REVIEW'})</h2>
  <p>${escapeHtml(summary).replace(/\n/g, '<br/>')}</p>
  <hr/>
  <h3>Lead Info</h3>
  <ul>
    <li><strong>Name:</strong> ${escapeHtml(lead.name)}</li>
    <li><strong>Email:</strong> ${escapeHtml(lead.email)}</li>
    <li><strong>Company:</strong> ${escapeHtml(lead.company)}</li>
    <li><strong>Phone:</strong> ${escapeHtml(lead.phone)}</li>
    <li><strong>Intent:</strong> ${escapeHtml(lead.intent)}</li>
  </ul>
  <hr/>
  <h3>Transcript</h3>
  <pre style="white-space:pre-wrap">${escapeHtml(fullText)}</pre>
  `;
  await sendEmail({ subject, html });
}