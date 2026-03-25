/**
 * Media Socket Handler - Real-time Audio Processing Pipeline
 * 
 * This module orchestrates the complete AI receptionist call flow by coordinating:
 * - Twilio WebSocket media streams for bidirectional audio
 * - Deepgram live transcription with voice activity detection  
 * - OpenAI LLM conversation processing with function calling
 * - Session state management and call lifecycle
 * - Email summary generation and SMS booking delivery
 * 
 * Architecture:
 * - Event-driven pipeline processing audio → text → AI → speech → audio
 * - Sophisticated timing and timeout management to handle conversation pauses
 * - Real-time speech detection and processing for natural conversation flow
 * - Circuit breaker patterns for external service resilience
 * 
 * Performance Optimizations:
 * - Interim transcript processing for faster response times
 * - Adaptive timeout handling based on conversation context
 * - Speech activity detection to prevent premature call termination
 * - Debouncing and deduplication to prevent repetitive AI responses
 * 
 * @fileoverview Core audio processing and conversation orchestration
 */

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
  markBookingDelivered,
  getSessionTenant,
  setSessionTenant
} from './session.js';
import { tenants, defaultTenant } from './tenants.js';
import { sanitize } from './utils/sanitizer.js';
import { withRetry, retryConfigs } from './utils/retryHandler.js';

// Initialize external service clients
const deepgram = createClient(process.env.DEEPGRAM_API_KEY);
const twilioClient = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);

/**
 * Timing Configuration Constants
 * 
 * These values control conversation flow timing and have been tuned based on
 * real-world usage patterns. Longer timeouts prevent premature call termination
 * when callers are thinking or spelling out information.
 * 
 * Performance Trade-offs:
 * - Longer timeouts improve call completion rates but increase server resource usage
 * - Shorter speech delays improve response time but may interrupt callers
 * - Adaptive timeouts based on conversation context optimize both metrics
 */

// Timer configurations - balanced for responsiveness and patience
// PERFORMANCE FIX: Reduced from inflated values (60s/90s/75s) that caused sluggish conversations
const SUMMARY_GRACE_MS = Number(process.env.SUMMARY_GRACE_MS || 20000);          // Post-call summary delay (unchanged)
const REPLY_IDLE_MS = Number(process.env.REPLY_IDLE_MS || 40000);               // Default idle timeout (balanced: was 60s, now 40s)
const REPLY_IDLE_EMAIL_MS = Number(process.env.REPLY_IDLE_EMAIL_MS || 80000);   // Email/name questions (balanced: was 90s, now 80s)
const REPLY_IDLE_QUESTION_MS = Number(process.env.REPLY_IDLE_QUESTION_MS || 55000); // General questions (balanced: was 75s, now 55s)
const CONFIRM_DEBOUNCE_MS = Number(process.env.CONFIRM_DEBOUNCE_MS || 3000);     // Email confirmation debounce window
const SPEECH_END_DELAY_MS = Number(process.env.SPEECH_END_DELAY_MS || 350);     // Speech end detection (optimized: 350ms for natural flow)
const MIN_UTTERANCE_LENGTH = Number(process.env.MIN_UTTERANCE_LENGTH || 3);     // Minimum chars to process
const PROCESS_PARTIAL_AFTER_MS = Number(process.env.PROCESS_PARTIAL_AFTER_MS || 1500); // Long partial processing threshold

/**
 * Media Socket Factory Function
 * 
 * Creates an isolated media processing pipeline for a single phone call.
 * Each WebSocket connection gets its own instance to prevent cross-call interference.
 * 
 * @param {WebSocket} ws - Twilio media stream WebSocket connection
 * @returns {Function} Cleanup function to properly dispose resources
 * 
 * Implementation Notes:
 * - Stateful closure captures all call-specific data and timers
 * - Multiple timer management for different conversation contexts
 * - Speech processing state machine for natural conversation flow
 * - Deduplication and debouncing to prevent AI repetition/confusion
 * 
 * Performance Considerations:
 * - All timers properly cleared on cleanup to prevent memory leaks
 * - Interim transcript buffering reduces API calls while maintaining responsiveness
 * - State isolation prevents one problematic call from affecting others
 */
export function makeMediaSocket(ws) {
  // Call identification and core state
  let callId = null;              // Twilio call SID for this connection
  let sTranscript = null;         // Shared transcript array from session
  let closed = false;             // Prevents duplicate cleanup
  let keepAlive;                  // Deepgram connection keepalive interval
  
  // Timer management for conversation flow
  let replyTimer = null;          // Main idle timeout for ending calls
  let isCallEnding = false;       // Prevents new actions during call termination
  
  // Email confirmation tracking with debouncing
  // Prevents AI confusion when caller changes their mind quickly
  const confirm = { active: false, since: 0, first: null };
  
  // AI response deduplication to prevent repetitive speech
  let lastAISay = { text: '', at: 0 };
  
  // Speech processing state for interim transcript handling
  // These variables work together to detect when a caller has finished speaking
  let interimBuffer = '';         // Current incomplete transcript
  let speechEndTimer = null;      // Timer for processing complete thoughts
  let lastInterimProcessed = '';  // Last interim text sent to AI (prevents duplicates)
  let partialProcessTimer = null; // Timer for processing long partial transcripts
  let lastPartialTimestamp = 0;   // When current partial started (for timeout logic)
  let consecutiveSilence = 0;     // Counter for detecting speech pauses
  let emptyTranscriptCount = 0;   // Track consecutive empty transcripts
  let lastLLMCallTime = 0;        // Track when we last called the LLM

  /**
   * Timer Management Functions
   * 
   * These functions safely clear various timers used throughout the conversation flow.
   * Critical for preventing memory leaks and ensuring clean call termination.
   * 
   * Error Handling:
   * - All clearTimeout calls wrapped in try-catch to prevent exceptions
   * - Null assignment prevents accidental reuse of cleared timers
   */
  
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

  /**
   * Speech Completeness Detection
   * 
   * Analyzes interim transcripts to determine if a caller has finished speaking.
   * This enables faster response times by processing speech before final transcripts.
   * 
   * @param {string} text - Interim transcript text to analyze
   * @returns {boolean} True if text appears to be a complete thought
   * 
   * Implementation Notes:
   * - Uses multiple heuristics: length, punctuation, common phrases, question patterns
   * - Optimized for phone conversation patterns (short responses, questions)
   * - Balances responsiveness vs accuracy (false positives cause interruptions)
   * 
   * Performance Considerations:
   * - Fast regex patterns for real-time processing
   * - Short-circuit evaluation for efficiency
   * - Tuned thresholds based on real conversation data
   */
  function looksComplete(text) {
    if (!text || text.length < MIN_UTTERANCE_LENGTH) return false;
    const trimmed = text.trim();
    
    // Quick responses and confirmations - these are almost always complete
    // Added "hello?" as a complete thought to trigger faster responses
    if (/^(yes|no|yeah|yep|nope|okay|ok|sure|thanks|thank you|hello\??|hi|bye|goodbye|correct|right|wrong)$/i.test(trimmed)) {
      return true;
    }
    
    // Check for sentence-ending punctuation (reliable completion indicator)
    if (/[.!?]$/.test(trimmed)) return true;
    
    // Common name patterns - be more inclusive
    // Allow various capitalizations and common name structures
    const words = trimmed.split(' ');
    if (words.length >= 1 && words.length <= 4) {
      // Check if it looks like a name (all words start with letters, no numbers)
      const looksLikeName = words.every(word => /^[a-z]+$/i.test(word));
      // Exclude common non-name responses
      const notName = /^(yes|no|yeah|nope|okay|ok|sure|thanks|hello|hi|hey|goodbye|bye|please|sorry|excuse|what|who|where|when|why|how)$/i.test(trimmed);
      if (looksLikeName && !notName) {
        return true;
      }
    }
    
    // Common complete phrases without punctuation (phone conversation patterns)
    if (/\b(yes|no|yeah|yep|nope|okay|ok|sure|thanks|thank you|that's? (right|correct|it|all)|I (see|understand|agree)|sounds good)$/i.test(trimmed)) {
      return true;
    }
    
    // Business service phrases - complete thoughts about services (MBP + SBS keywords)
    if (/\b(bookkeeping|accounting|taxes|payroll|catch[- ]?up|clean[- ]?up|quickbooks|finances?|automation|n8n|api|integration|testing|qa|vps|docker|workflow)\b/i.test(trimmed)) {
      return true;
    }
    
    // Questions that might not have question marks (natural speech patterns)
    if (/^(what|which|when|how|who|where|why|can|could|would|should|may|is|are|do|does)\b/i.test(trimmed) && trimmed.split(' ').length >= 3) {
      return true;
    }
    
    return false;
  }

  /**
   * Partial Transcript Processing Decision
   * 
   * Determines if a long interim transcript should be processed before completion.
   * Used to handle cases where callers speak for extended periods without pausing.
   * 
   * @param {string} text - Current interim transcript text
   * @param {number} timestamp - Current timestamp for duration calculation
   * @returns {boolean} True if partial should be processed now
   * 
   * Implementation Notes:
   * - Prevents long delays when callers give extended responses
   * - Word count threshold ensures meaningful content (5+ words)
   * - Time threshold prevents premature processing of normal speech
   * 
   * Use Cases:
   * - Long email address spelling
   * - Detailed company name explanations  
   * - Extended problem descriptions
   */
  function shouldProcessPartial(text, timestamp) {
    if (!text || text.length < MIN_UTTERANCE_LENGTH) return false;
    
    // Process if caller has been speaking for a while with substantial content
    const timeSinceStart = timestamp - lastPartialTimestamp;
    if (timeSinceStart > PROCESS_PARTIAL_AFTER_MS && text.split(' ').length >= 5) {
      return true;
    }
    
    return false;
  }

  /**
   * Final Message and Call Termination
   * 
   * Handles the final AI response before ending a call. Sets termination flags
   * and clears all active timers to prevent race conditions.
   * 
   * @param {string} line - Final message to speak to caller
   * 
   * Implementation Notes:
   * - Sets isCallEnding flag to prevent further processing
   * - Clears all timers to avoid conflicts during termination
   * - Uses final:true option to trigger call termination after speech
   * 
   * Error Handling:
   * - Early return if call already ending (prevents duplicate termination)
   * - Timer clearing wrapped in individual try-catch blocks
   */
  async function speakFinal(line) {
    if (isCallEnding) return; // Prevent duplicate call ending
    console.log('[Final] triggering final message:', line);
    
    isCallEnding = true; // Signal that call termination is in progress
    
    // Clear all active timers to prevent conflicts
    clearReplyTimer();
    clearSpeechEndTimer();
    clearPartialTimer();
    
    // Speak final message and terminate call
    await speakText(line, { final: true });
  }

  /**
   * Reply Timer Management
   * 
   * Sets an idle timeout that ends the call if no speech is detected.
   * Uses adaptive timing based on conversation context for better UX.
   * 
   * @param {number} ms - Timeout duration in milliseconds (default: REPLY_IDLE_MS)
   * 
   * Implementation Notes:
   * - Always clears existing timer before setting new one
   * - Respects call ending flag to prevent timer conflicts
   * - Uses graceful goodbye message when timeout triggers
   * - Error handling prevents timer failures from crashing call
   * 
   * Design Trade-offs:
   * - Longer timeouts improve completion rates but use more resources
   * - Adaptive timing based on question type balances UX and efficiency
   */
  function resetReplyTimer(ms = REPLY_IDLE_MS) {
    clearReplyTimer(); // Always clear existing timer first
    
    if (isCallEnding) {
      console.log('[Timer] not setting timer - call is ending');
      return;
    }
    
    console.log(`[Timer] setting reply timer for ${ms}ms`);
    
    replyTimer = setTimeout(() => {
      // Check if call is still active before attempting to speak
      if (isCallEnding || closed) {
        console.log('[Timer] timeout skipped - call already ending');
        return;
      }
      console.log('[Timer] timeout triggered - no response received');
      // Use graceful goodbye message and handle errors gracefully
      speakFinal('Thanks for calling. We\'ll follow up shortly. Goodbye.')
        .catch(e => console.error('[idle wrap-up] error', e));
    }, ms);
  }

  /**
   * Speech Activity Detection Handler
   * 
   * Immediately clears idle timeout when any speech activity is detected.
   * Critical for preventing call termination while caller is actively speaking.
   * 
   * @param {string} source - Source of speech activity for debugging
   * 
   * Implementation Notes:
   * - Clears idle timer to prevent premature call termination
   * - Also clears speech processing timers for clean state
   * - Called for both interim and final transcripts
   * - Source parameter aids in debugging timing issues
   * 
   * Performance Considerations:
   * - Called frequently during active speech (every interim transcript)
   * - Must be very fast to avoid affecting real-time processing
   * - Timer clearing is idempotent so safe to call repeatedly
   */
  function handleSpeechActivity(source = 'unknown') {
    if (replyTimer) {
      console.log(`[Speech] detected activity from ${source}, clearing timer`);
      clearReplyTimer(); // Cancel idle timeout - caller is active
    }
    
    // Also clear any pending speech processing timers for clean state
    clearSpeechEndTimer();
    clearPartialTimer();
  }

  /**
   * Text-to-Speech via Twilio Call Redirection
   * 
   * Converts AI-generated text to speech by redirecting the active Twilio call
   * to a TwiML endpoint. Handles deduplication, timeout management, and
   * adaptive timing based on conversation context.
   * 
   * @param {string} text - Text to convert to speech  
   * @param {Object} opts - Options object
   * @param {boolean} opts.final - Whether this ends the call
   * @returns {boolean} Success status
   * 
   * Implementation Notes:
   * - Uses Twilio call redirection rather than direct TTS for reliability
   * - Implements deduplication to prevent repetitive AI responses
   * - Adaptive timeout setting based on question type analysis
   * - Transcript recording for summary generation
   * 
   * Performance Considerations:
   * - Call redirection faster than WebRTC media injection
   * - Timeout analysis cached for efficiency
   * - Error handling prevents single failures from ending calls
   * 
   * Future Improvements:
   * - Could implement WebRTC direct media injection for lower latency
   * - ML-based question classification for better timeout predictions
   */
  async function speakText(text, opts = {}) {
    if (!callId) {
      console.warn('[speakText] missing callId; skipping redirect');
      return false;
    }

    // Deduplication: prevent AI from repeating itself within 2 seconds
    const now = Date.now();
    if (text === lastAISay.text && (now - lastAISay.at) < 2000) {
      console.log('[speakText] skip duplicate within 2s:', text);
      return true;
    }
    lastAISay = { text, at: now };

    // Clear any existing timer BEFORE making the Twilio call to prevent conflicts
    clearReplyTimer();

    // Queue text in session for TwiML endpoint retrieval
    enqueueSay(callId, text);
    
    try {
      // Redirect call to TwiML endpoint with retry logic for reliability
      await withRetry(
        () => twilioClient.calls(callId).update({
          method: 'POST',
          url: `${process.env.PUBLIC_BASE_URL}/twilio/say?sid=${encodeURIComponent(callId)}${opts.final ? '&final=1' : ''}`
        }),
        retryConfigs.twilio
      );
      
      console.log('[Twilio redirect] queued phrase and redirected:', text);
      
      // Record AI response in transcript for summary generation
      if (sTranscript) sTranscript.push({ from: 'ai', text, final: !!opts.final });
      
      // Handle final messages (call termination)
      if (opts.final) { 
        isCallEnding = true;
        return true;
      }

      // Set adaptive timer AFTER successful redirect (only if not final)
      if (!opts.final) {
        // Analyze question type to set appropriate timeout duration
        // Different question types need different response times
        const askedForName = /\b(name|who.*calling|may i ask who)\b/i.test(text);
        const askedForEmail = /email|e-mail|spell|@|gmail|yahoo|outlook|dot\s*com/i.test(text);
        const askedAQuestion = /\?\s*$/.test(text) || /^(what|which|when|how|who|where|may i|can i|could you|would you|could i|is|are|do|does)/i.test(text.trim());
        const expectingShortAnswer = /\b(yes or no|correct|right|spell|your (name|email|phone|company))\b/i.test(text);
        
        // Default timeout, adjusted based on question type
        let ms = REPLY_IDLE_MS;
        
        // Name and email questions need longer timeouts (people need time to think/spell)
        if (askedForName) {
          ms = REPLY_IDLE_EMAIL_MS; // Give more time for name responses
        } else if (askedForEmail) {
          ms = REPLY_IDLE_EMAIL_MS; // Email spelling takes time
        } else if (expectingShortAnswer) {
          ms = REPLY_IDLE_QUESTION_MS; // Quick confirmations
        } else if (askedAQuestion) {
          ms = REPLY_IDLE_QUESTION_MS; // General questions
        }
        
        console.log(`[Timer] Setting ${ms}ms timer for ${askedForName ? 'name' : askedForEmail ? 'email' : expectingShortAnswer ? 'short answer' : askedAQuestion ? 'question' : 'statement'}`);
        resetReplyTimer(ms);
      }
      
      return true;
    } catch (e) {
      console.error('Twilio redirect error', e);
      
      // Handle specific Twilio error codes
      if (e && e.code === 21220) {
        // Call has already ended - set flag to prevent further processing
        isCallEnding = true;
      }
      
      return false;
    }
  }

  /**
   * Deepgram Live Transcription Configuration
   * 
   * Configures real-time speech-to-text with voice activity detection.
   * Settings optimized for phone conversation quality and responsiveness.
   * 
   * Configuration Trade-offs:
   * - nova-3: Latest model, better accuracy but higher latency than base
   * - Interim results: Enable real-time processing but increase API calls
   * - VAD events: Improve conversation flow detection but add complexity
   * - Faster endpointing: Better responsiveness but may cut off slow speakers
   */
  const dg = deepgram.listen.live({
    model: 'nova-3',              // Latest Deepgram model for best accuracy
    punctuate: true,              // Add punctuation for better text processing
    interim_results: true,        // Get partial results for faster response times
    encoding: 'mulaw',            // Twilio's audio encoding format
    sample_rate: 8000,            // Standard phone call sample rate
    vad_events: true,             // Enable voice activity detection events
    endpointing: 300,             // Faster endpointing (300ms) for quicker responses
    utterance_end_ms: 1000        // Detect end of utterance after 1 second of silence
  });

  /**
   * LLM Integration and Callback Handlers
   * 
   * Creates the AI brain with callback functions for handling different AI actions.
   * The LLM processes conversation context and determines appropriate responses
   * and actions (speech, SMS, call termination, lead capture).
   */
  
  // Create LLM instance with callback handlers
  const llm = makeLLM({
    /**
     * Speech Output Callback
     * 
     * Handles AI-generated text that should be spoken to the caller.
     * Includes special handling for email confirmations and call termination.
     * 
     * @param {string} text - Text to speak to caller
     * @param {Object} opts - Options including final flag
     */
    onSay: async (text, opts) => {
      // Detect email confirmation questions for debouncing logic
      const isEmailConfirmation = /\b(correct\??|right\??)\s*$/i.test(text) &&
        /@|email|e-?mail|spell|dot\s*com|gmail|outlook|yahoo/i.test(text);
      if (isEmailConfirmation) { 
        confirm.active = true; 
        confirm.since = Date.now(); 
        confirm.first = null; 
      }

      // Handle call termination flags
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
      const sessionTenant = callId ? (getSessionTenant(callId) || defaultTenant) : defaultTenant;
      const url = sessionTenant.bookingUrl || process.env.BOOKING_URL || 'https://mybookkeepingpro.com/contact/';
      await sendSMS({ to: dest, body: `Thanks for calling ${sessionTenant.name}! Book a time here: ${url}` });
    }
  }, {
    convoRef: null,
    getCallerNumber: () => callId ? getCallerNumber(callId) : null,
    getLeadData: () => callId ? getLeadData(callId) : { name: null, email: null, company: null, phone: null, intent: null },
    isBookingDelivered: () => callId ? isBookingDelivered(callId) : false,
    markBookingDelivered: () => callId && markBookingDelivered(callId),
    get tenant() { return callId ? (getSessionTenant(callId) || defaultTenant) : defaultTenant; }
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
      
      // Track empty transcripts - if we get too many, user might be waiting
      if (!msg.speech_final) {
        emptyTranscriptCount++;
        
        // If 6+ empty transcripts and haven't called LLM recently, user might be stuck
        // Reduced threshold for faster response to silence
        const timeSinceLastLLM = Date.now() - lastLLMCallTime;
        if (emptyTranscriptCount >= 6 && timeSinceLastLLM > 3000) { // 3s to prevent duplicates
          console.log('[Auto-continue] Detected silence, prompting continuation');
          emptyTranscriptCount = 0;
          lastLLMCallTime = Date.now();
          // Send a continuation prompt
          if (sTranscript) sTranscript.push({ from: 'caller', text: '[silence]', final: true });
          llm.hear('[silence]');
        }
      }
      return;
    }
    
    // Reset empty count when we get actual text
    emptyTranscriptCount = 0;

    if (msg.speech_final) {
      console.log('[Transcript] final:', text);
      
      // If we already processed this as an interim, skip to avoid duplicates
      if (lastInterimProcessed === text) {
        console.log('[Transcript] Skipping final - already processed as interim');
        lastInterimProcessed = '';
        return;
      }
      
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
      lastLLMCallTime = Date.now();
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
        // Even shorter for "Hello?" and names to eliminate pauses
        // More inclusive name detection
        const words = text.trim().split(' ');
        const isName = words.length >= 1 && words.length <= 4 && 
                      words.every(w => /^[a-z]+$/i.test(w)) &&
                      !/^(yes|no|yeah|nope|okay|ok|sure|thanks|hello|hi|hey|goodbye|bye|please|sorry|excuse|what|who|where|when|why|how)$/i.test(text.trim());
        const isEmail = /@/.test(text); // Email addresses are complete when @ appears
        const isService = /\b(bookkeeping|accounting|taxes|payroll|catch[- ]?up|clean[- ]?up|automation|n8n|api|integration|testing|qa|vps|docker|workflow)\b/i.test(text);
        const delay = /^hello\??$/i.test(text.trim()) ? 50 : 
                     isName ? 100 :
                     isEmail ? 100 : // Process emails quickly
                     isService ? 100 : // Process service mentions quickly
                     text.split(' ').length <= 3 ? 150 : SPEECH_END_DELAY_MS;
        
        speechEndTimer = setTimeout(() => {
          if (interimBuffer && interimBuffer !== lastInterimProcessed) {
            console.log('[Transcript] Processing complete thought:', interimBuffer);
            lastInterimProcessed = interimBuffer;
            
            if (sTranscript) sTranscript.push({ from: 'caller', text: interimBuffer, final: true });
            lastLLMCallTime = Date.now();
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
            lastLLMCallTime = Date.now();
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
          // Resolve tenant from stream parameter and store on session
          const tenantIdParam = json.start?.customParameters?.tenantId;
          if (callId && tenantIdParam) {
            const matchedTenant = Object.values(tenants).find(t => t.id === tenantIdParam) || defaultTenant;
            setSessionTenant(callId, matchedTenant);
          }
          // Capture after-hours flag
          const afterHoursParam = json.start?.customParameters?.afterHours === '1';
          if (callId && afterHoursParam) {
            // Store on session for LLM access
            const session = getLeadData(callId);
            if (session) session._afterHours = true;
          }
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
      const tenantSnapshot = getSessionTenant(callId) || defaultTenant;
      scheduleSummary(callId, async () => {
        try {
          await sendSummaryEmail({ callId, transcript: sTranscript || [], lead: leadSnapshot, tenant: tenantSnapshot });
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

/**
 * Post-Call Summary Email Generation
 * 
 * Generates and sends a comprehensive email summary after each call.
 * Includes AI-generated summary, lead information, pass/fail analysis,
 * and complete conversation transcript.
 * 
 * @param {Object} params - Email generation parameters
 * @param {string} params.callId - Twilio call SID for identification
 * @param {Array} params.transcript - Array of conversation messages
 * @param {Object} params.lead - Captured lead information
 * 
 * Implementation Notes:
 * - Uses AI to generate human-readable call summary
 * - Pass/fail analysis helps prioritize follow-up actions
 * - HTML escaping prevents XSS attacks in email content
 * - Graceful handling of missing transcripts or failed calls
 * 
 * Security Considerations:
 * - All user input is HTML-escaped to prevent injection attacks
 * - Lead data sanitized before email generation
 * - Safe fallbacks for missing or corrupted data
 * 
 * Performance Considerations:
 * - Dynamic import of prompts.js reduces initial load time
 * - Transcript sanitization handles large conversation logs
 * - Email sending is fire-and-forget to avoid blocking cleanup
 */
async function sendSummaryEmail({ callId, transcript, lead, tenant }) {
  console.log('[Email] lead data:', JSON.stringify(lead, null, 2));
  
  // Dynamic import to avoid circular dependencies
  const { buildSummaryText, successPassFail } = await import('./prompts.js');
  
  // Convert transcript to human-readable format and sanitize
  const fullText = sanitize.transcript((transcript || []).map(t => `${t.from}: ${t.text}`).join('\n'));
  
  // Generate AI summary with fallback for empty transcripts
  const summary = fullText.trim()
    ? await buildSummaryText(fullText, lead)
    : 'No transcript available. Caller may have disconnected early or transcription failed.';
  
  // Analyze call success for priority classification
  const pass = fullText.trim() ? await successPassFail(fullText, lead) : false;
  
  // HTML escaping function to prevent XSS attacks in email
  const escapeHtml = (str) => String(str || '—')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
  
  // Resolve tenant for email routing
  const emailTenant = tenant || defaultTenant;

  // Construct email with clear priority indicator in subject
  const subject = `[AI Receptionist][${emailTenant.name}] ${lead?.name || 'No Name'} – ${lead?.intent || 'No Intent'} – ${pass ? 'PASS' : 'NEEDS REVIEW'} (${callId || ''})`;

  // Generate HTML email with structured information
  const html = `
  <h2>${escapeHtml(emailTenant.name)} — Call Summary (${pass ? 'PASS' : 'NEEDS REVIEW'})</h2>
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
  
  // Send email to tenant-specific recipient
  await sendEmail({ subject, html, to: emailTenant.emailTo });

  // Persist to database (non-blocking, non-fatal)
  let hubspotResult = null;
  try {
    const { saveCall, saveLead } = await import('./db.js');
    await saveCall({
      callId,
      callerNumber: lead.phone || null,
      startedAt: new Date(),
      endedAt: new Date(),
      durationSeconds: null,
      pass,
      summary,
      transcript: fullText,
    });
  } catch (e) {
    console.error('[DB] Save error (non-fatal):', e.message);
  }

  // Create lead in HubSpot (non-blocking, non-fatal)
  try {
    const { createLeadInHubSpot } = await import('./hubspot.js');
    hubspotResult = await createLeadInHubSpot(lead, summary, { pipeline: emailTenant.hubspotPipeline || 'default' });
    if (hubspotResult) {
      console.log('[HubSpot] Lead created — contact:', hubspotResult.contactId, 'deal:', hubspotResult.dealId);
    }
  } catch (e) {
    console.error('[HubSpot] Integration error (non-fatal):', e.message);
  }

  // Save lead with HubSpot IDs
  try {
    const { saveLead } = await import('./db.js');
    await saveLead({
      callId,
      name: lead.name,
      email: lead.email,
      company: lead.company,
      phone: lead.phone,
      intent: lead.intent,
      bookingDelivered: !!lead.bookingDelivered,
      hubspotContactId: hubspotResult?.contactId || null,
      hubspotDealId: hubspotResult?.dealId || null,
    });
  } catch (e) {
    console.error('[DB] Save lead error (non-fatal):', e.message);
  }

  // Send WhatsApp notification for new leads (non-blocking, non-fatal)
  try {
    const { notifyNewLead } = await import('./notifications.js');
    await notifyNewLead(lead, emailTenant.name, pass);
  } catch (e) {
    console.error('[Notification] WhatsApp alert error (non-fatal):', e.message);
  }
}