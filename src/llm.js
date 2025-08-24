/**
 * LLM Integration Module - AI Conversation Processing
 * 
 * This module handles all OpenAI integration for the AI receptionist system.
 * It processes natural language conversations, extracts structured data using
 * function calling, and maintains conversation context across call interruptions.
 * 
 * Key Features:
 * - Function calling for lead capture, SMS sending, and call termination
 * - Circuit breaker pattern for API resilience  
 * - Conversation context management with session persistence
 * - Intelligent hang-up detection to prevent premature call termination
 * - Dynamic system prompts with caller context injection
 * 
 * Architecture:
 * - Stateful conversation management with shared session references
 * - Callback-based integration with media socket for loose coupling
 * - Retry logic and circuit breakers for production reliability
 * - Token management to prevent context overflow
 * 
 * Performance Optimizations:
 * - Context window limiting (20 messages) to control token usage
 * - Circuit breaker prevents cascade failures during API outages
 * - Smart response truncation for TTS optimization
 * 
 * @fileoverview OpenAI integration and conversation management
 */

import { OpenAI } from 'openai';
import { SYSTEM_PROMPT } from './prompts.js';
import { FAQS } from './faqs.js';
import { withRetry, retryConfigs } from './utils/retryHandler.js';
import { CircuitBreaker } from './utils/circuitBreaker.js';

// Initialize OpenAI client and circuit breaker for resilience
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
// PERFORMANCE FIX: Increased timeout from 10s to 20s and failure threshold from 3 to 5
// OpenAI can take 10-15s for complex responses, especially with function calling
// More forgiving thresholds prevent false circuit breaks during normal operation
const openaiCircuit = new CircuitBreaker(5, 20000, 30000); // 5 failures (was 3), 20s timeout (was 10s), 30s recovery

/**
 * LLM Factory Function
 * 
 * Creates a stateful LLM instance for a single call conversation.
 * Manages conversation context, function calling, and callback integration.
 * 
 * @param {Object} handlers - Callback functions for LLM actions
 * @param {Function} handlers.onSay - Called when AI wants to speak
 * @param {Function} handlers.onHangup - Called when AI ends call
 * @param {Function} handlers.onLead - Called when lead data is captured
 * @param {Function} handlers.onSendSMS - Called when SMS should be sent
 * @param {Object} options - Configuration options and session references
 * @returns {Object} LLM interface with start/hear methods
 * 
 * Implementation Notes:
 * - Uses shared session references to survive WebSocket reconnections
 * - Callback pattern enables loose coupling with media socket
 * - State management prevents duplicate call termination
 * - Dynamic lead data access maintains synchronization
 * 
 * Design Trade-offs:
 * - Callback pattern vs direct integration: Enables testing and modularity
 * - Session sharing vs local state: Enables reconnection recovery
 * - Stateful vs stateless: Required for conversation context
 */
export function makeLLM(handlers, options = {}) {
  // Conversation state management
  const state = { started: false };
  
  // Use shared conversation reference from session to survive stream reconnects
  let convo = options.convoRef || [];
  
  // Lead state accessors - use session data for synchronization across reconnects
  const getLeadState = () => options.getLeadData ? options.getLeadData() : { name: null, email: null, company: null, phone: null, intent: null };
  const isBookingDelivered = () => options.isBookingDelivered ? options.isBookingDelivered() : false;
  const markBookingDelivered = () => options.markBookingDelivered && options.markBookingDelivered();
  
  // Conversation tracking for context-aware decisions
  let lastUserText = '';
  let endedOnce = false; // Prevent multiple hang_up function calls
  
  // Callback function wrappers for cleaner code
  const hang = () => handlers.onHangup && handlers.onHangup();
  const lead = (fields) => handlers.onLead && handlers.onLead(fields);
  const sendSMS = (to) => handlers.onSendSMS && handlers.onSendSMS(to);
  const say = async (text, opts={}) => handlers.onSay && handlers.onSay(text, opts);

  /**
   * Response Truncation for Natural Conversation Flow
   * 
   * Limits AI responses to single questions or sentences to maintain
   * natural phone conversation patterns. Prevents AI from overwhelming
   * callers with multiple questions or long explanations.
   * 
   * @param {string} s - AI-generated response text
   * @returns {string} Truncated response containing only the first question/sentence
   * 
   * Implementation Notes:
   * - Prioritizes questions (ending with ?) over statements
   * - Falls back to sentence boundaries (periods) if no questions
   * - Hard limit of 240 characters for extreme cases
   * - Line breaks indicate natural stopping points
   * 
   * Design Rationale:
   * - Phone conversations work best with turn-taking
   * - Multiple questions confuse callers and reduce response quality
   * - TTS works better with shorter, focused statements
   */
  function enforceOneQuestion(s) {
    if (!s) return s;
    
    // Find first question mark - questions take priority
    const q = s.indexOf('?'); 
    if (q !== -1) return s.slice(0, q + 1).trim();
    
    // Find first sentence boundary
    const dot = s.indexOf('.'); 
    if (dot !== -1) return s.slice(0, dot + 1).trim();
    
    // Fallback: first line with character limit
    return s.split('\n')[0].slice(0, 240).trim();
  }

  /**
   * Main Conversation Processing Function
   * 
   * Processes caller input through OpenAI's chat completion API with function calling.
   * Handles conversation context, tool execution, and response generation.
   * 
   * @param {string} userText - Transcribed text from the caller
   * 
   * Implementation Notes:
   * - Maintains conversation context in shared session array
   * - Uses function calling for structured data extraction and actions
   * - Dynamic system prompt injection with caller context
   * - Circuit breaker and retry logic for API resilience
   * - Context window management to prevent token overflow
   * 
   * Function Calling:
   * - lead_capture: Extracts and stores lead information
   * - send_booking_sms: Sends booking link via SMS
   * - hang_up: Determines when to end calls gracefully
   * 
   * Error Handling:
   * - Circuit breaker prevents cascade failures
   * - Fallback responses when OpenAI is unavailable
   * - Graceful handling of malformed function arguments
   * 
   * Performance Considerations:
   * - Context limited to 20 messages to control token usage
   * - Tool specifications cached for efficiency
   * - Response streaming not used due to TTS integration requirements
   */
  let lastRunTime = 0;
  const run = async (userText) => {
    // Prevent running too frequently (within 1 second)
    const now = Date.now();
    if (now - lastRunTime < 1000) {
      console.log('[LLM] Skipping - called too recently');
      return;
    }
    lastRunTime = now;
    
    // Handle silence detection - continue conversation flow
    if (userText === '[silence]') {
      console.log('[LLM] Handling silence - continuing conversation');
      // Don't add silence to conversation, just trigger continuation
      userText = ''; // Let AI continue based on context
    } else {
      // Add user message to conversation context
      convo.push({ role: 'user', content: userText });
    }
    lastUserText = userText || '';
    
    // Get caller number for dynamic system prompt injection
    const callerNumber = options.getCallerNumber ? options.getCallerNumber() : null;
    
    // Define available function tools for the AI
    const toolSpec = [
      {
        type: 'function',
        function: {
          name: 'lead_capture',
          description: 'Capture lead fields',
          parameters: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              email: { type: 'string' },
              company: { type: 'string' },
              phone: { type: 'string' },
              intent: { type: 'string', enum: ['bookkeeping', 'catchup', 'both'] }
            }, additionalProperties: false
          }
        }
      },
      {
        type: 'function',
        function: {
          name: 'send_booking_sms',
          description: 'Send SMS with booking link to the caller phone number',
          parameters: { type: 'object', properties: { to: { type: 'string' } }, required: ['to'] }
        }
      },
      {
        type: 'function',
        function: {
          name: 'hang_up',
          description: 'Politely end spam/sales calls',
          parameters: { type: 'object', properties: {} }
        }
      }
    ];

    // Create dynamic system prompt with caller context
    let systemPrompt = SYSTEM_PROMPT(FAQS);
    if (callerNumber) {
      systemPrompt += `\n\nCALLER CONTEXT:\n- The caller is calling from: ${callerNumber}\n- When asking for phone confirmation, you can reference "the number you're calling from" or mention the specific number.`;
    }
    
    const res = await openaiCircuit.execute(
      () => withRetry(
        () => openai.chat.completions.create({
          model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
          temperature: Number(process.env.OPENAI_TEMPERATURE || 0.5),
          messages: [
            { role: 'system', content: systemPrompt },
            ...convo.slice(-20) // Limit context to prevent token overflow
          ],
          tools: toolSpec,
          tool_choice: 'auto',
          max_tokens: 500 // Limit response size
        }),
        retryConfigs.openai
      ),
      // Fallback response if OpenAI is down
      async () => ({
        choices: [{
          message: {
            content: "I'm having trouble processing that right now. Could you please repeat that?",
            tool_calls: null
          }
        }]
      })
    );

    const msg = res.choices[0].message;
    let didSendSMS = false;
    if (msg.tool_calls && msg.tool_calls.length) {
      for (const call of msg.tool_calls) {
        if (call.function.name === 'lead_capture') {
          try {
            const raw = JSON.parse(call.function.arguments || '{}');
            console.log('[Debug] lead_capture raw input:', raw);
            // only merge non-empty fields to avoid clobbering (e.g., name:null)
            const patch = {};
            for (const k of ['name','email','company','phone','intent']) {
              const v = raw?.[k];
              if (v !== undefined && v !== null && String(v).trim() !== '' && String(v).trim() !== '###-###-####') {
                // Additional validation for specific fields
                if (k === 'email' && !v.includes('@')) continue;
                if (k === 'phone' && v.length < 10) continue;
                // Filter out obvious mis-transcriptions for names
                if (k === 'name') {
                  const nameStr = String(v).trim();
                  // Skip technical/nonsense words that are clearly not names
                  if (/^(transmit|submit|commit|permit|admit|omit|emit)$/i.test(nameStr)) continue;
                }
                patch[k] = String(v).trim();
              }
            }
            console.log('[Debug] lead_capture filtered patch:', patch);
            if (Object.keys(patch).length) {
              lead(patch);
              // No need to update local leadState since we get it from session
              convo.push({ role: 'function', name: 'lead_capture', content: JSON.stringify(patch) });
            }
          } catch (e) {
            console.error('[Debug] lead_capture error:', e);
          }
        }
        if (call.function.name === 'send_booking_sms') {
          try {
            const { to } = JSON.parse(call.function.arguments || '{}');
            // Validate phone number format before sending SMS
            if (to && (to.startsWith('+') || /^\d{10,15}$/.test(to.replace(/\D/g, '')))) {
              await sendSMS(to);
              didSendSMS = true;
              markBookingDelivered();
              // reflect tool result in transcript so the fallback line can trigger
              convo.push({ role: 'function', name: 'send_booking_sms', content: JSON.stringify({ to, status: 'sent' }) });
            } else {
              console.warn('[SMS] Invalid phone number format, falling back to email:', to);
              // Mark as delivered but via email fallback
              markBookingDelivered();
              convo.push({ role: 'function', name: 'send_booking_sms', content: JSON.stringify({ to, status: 'failed_fallback_to_email' }) });
            }
          } catch (e) {
            console.error('[SMS] Error sending SMS, falling back to email:', e);
            markBookingDelivered();
            // Check if it's a Twilio trial account error
            const isTrialError = e.code === 21608 || e.message?.includes('unverified');
            const errorType = isTrialError ? 'trial_account_restriction' : 'sms_failed';
            convo.push({ role: 'function', name: 'send_booking_sms', content: JSON.stringify({ error: errorType, fallback: 'email' }) });
          }
        }
        if (call.function.name === 'hang_up') {
          // Only end if clearly spam OR caller says they're done OR we've delivered the booking link.
          const looksLikeOwnerOrSales = /\b(sales|marketing|robocall|auto(?:mated)?|press\s*1|transfer)\b/i.test(lastUserText || '');
          const callerSaysDone = /\b(no( thanks)?|nothing else|that('s| is) all|we('re| are) good|all set|bye|goodbye|thanks,? (bye|goodbye)|thank you|end (call|the call)|hang up)\b/i.test(lastUserText || '');
          // Get current lead state from session for accurate hang_up logic
          const currentLeadState = getLeadState();
          const bookingDelivered = isBookingDelivered();
          // Require core lead info for regular calls (name + email + some engagement indicator)
          const coreCaptured = !!(currentLeadState.name && currentLeadState.email && (currentLeadState.intent || bookingDelivered));
          const okToEnd = looksLikeOwnerOrSales || (coreCaptured && (callerSaysDone || bookingDelivered));
          
          console.log('[Debug] hang_up attempted:', {
            lastUserText,
            looksLikeOwnerOrSales,
            callerSaysDone,
            currentLeadState,
            bookingDelivered,
            coreCaptured,
            okToEnd,
            endedOnce
          });
          
          if (!okToEnd || endedOnce) {
            // Ignore premature hang_up; let the normal flow continue.
            console.log('[Debug] hang_up blocked');
            continue;
          }
          endedOnce = true;
          const line = looksLikeOwnerOrSales
            ? 'Thanks, we’re not interested. Please remove us from your list. Goodbye.'
            : 'Thanks for calling. We’ll follow up shortly. Goodbye.';
          convo.push({ role: 'assistant', content: line });
          await say(line, { final: true }); // speak and hang up in one turn
          return hang();
        }
      }
    }

    let text = enforceOneQuestion(msg.content?.trim());
    // Fallback if a tool ran but the assistant produced no text (e.g., after SMS)
    if (!text && (didSendSMS || isBookingDelivered() || (convo.at(-1)?.role === 'function' && convo.at(-1)?.name === 'send_booking_sms'))) {
      const lastFunctionCall = convo.at(-1);
      const functionResult = lastFunctionCall?.role === 'function' ? JSON.parse(lastFunctionCall.content || '{}') : {};
      
      if (didSendSMS && functionResult.status === 'sent') {
        text = 'I just texted you the booking link. Is there anything else I can help you with?';
      } else if (functionResult.error === 'trial_account_restriction') {
        text = 'I\'ll email you the booking link after our call instead. Is there anything else I can help you with?';
      } else if (functionResult.status === 'failed_fallback_to_email' || functionResult.fallback === 'email') {
        text = 'I\'ll email you the booking link after our call instead. Is there anything else I can help you with?';
      } else {
        text = 'I\'ll email you the booking link after our call. Is there anything else I can help you with?';
      }
    }
    
    // Check if caller said goodbye BEFORE generating response
    // Exclude "text please" and "email please" from goodbye triggers
    const isAskingForDelivery = /\b(text|email|send)\s*(me|please|it)/i.test(lastUserText || '');
    const callerSaidGoodbye = !isAskingForDelivery && /\b(no( thanks)?|nothing else|that('s| is) all|we('re| are) good|all set|bye|goodbye|thanks,? (bye|goodbye)|thank you|end (call|the call)|hang up)\b/i.test(lastUserText || '');
    const currentLeadState = getLeadState();
    const hasBasicInfo = !!(currentLeadState.name && currentLeadState.email);
    
    // If caller said goodbye and we have their info (but not if they're asking for text/email)
    if (callerSaidGoodbye && hasBasicInfo && !endedOnce && !isAskingForDelivery) {
      // Replace any response with the goodbye message
      text = 'Perfect—one of our bookkeepers will follow up shortly. Goodbye.';
      endedOnce = true;
      convo.push({ role: 'assistant', content: text });
      console.log('[Auto-termination] Delivering goodbye message');
      await say(text, { final: true });
      // Wait 3.5 seconds for message to complete before hanging up
      await new Promise(resolve => setTimeout(resolve, 3500));
      return hang();
    }
    
    // Check if this is a goodbye message that needs hang_up
    const isGoodbyeMessage = text && /\b(thanks for calling|we'?ll follow up shortly|goodbye|have a (great|good|nice) day|perfect.*bookkeeper.*follow up|one of our bookkeepers will follow up)\b/i.test(text);
    
    if (text) {
      convo.push({ role: 'assistant', content: text });
      
      // If this is a goodbye message from hang_up function, handle it
      if (isGoodbyeMessage && !endedOnce) {
        endedOnce = true;
        console.log('[Auto-termination] Delivering final goodbye message');
        await say(text, { final: true });
        // Wait 3.5 seconds for message to complete before hanging up
        await new Promise(resolve => setTimeout(resolve, 3500));
        return hang();
      } else {
        await say(text);
      }
    }
  };
  
  // allow swapping the convo reference after construction
  function __setConvo(ref) {
    if (Array.isArray(ref) && ref !== convo) {
      // move any existing history into the shared ref, then rebind
      if (convo.length) ref.push(...convo);
      convo = ref;
    }
  }

  return {
    start: async () => {
      if (state.started) return;
      state.started = true;
      const greeting = 'Hello, thank you for calling My Bookkeeping Pro dot com. I’m Morgan. May I have your name please?';
      convo.push({ role: 'assistant', content: greeting });
      await say(greeting);
    },
    hear: run,
    __setConvo
  };
}
