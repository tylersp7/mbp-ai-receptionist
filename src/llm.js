import { OpenAI } from 'openai';
import { SYSTEM_PROMPT } from './prompts.js';
import { FAQS } from './faqs.js';
import { withRetry, retryConfigs } from './utils/retryHandler.js';
import { CircuitBreaker } from './utils/circuitBreaker.js';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const openaiCircuit = new CircuitBreaker(3, 10000, 30000);

export function makeLLM(handlers, options = {}) {
  const state = { started: false };
  // Use shared convo ref from session so it survives stream reconnects
  let convo = options.convoRef || [];
  // Get lead state from session instead of local variable to maintain sync
  const getLeadState = () => options.getLeadData ? options.getLeadData() : { name: null, email: null, company: null, phone: null, intent: null };
  const isBookingDelivered = () => options.isBookingDelivered ? options.isBookingDelivered() : false;
  const markBookingDelivered = () => options.markBookingDelivered && options.markBookingDelivered();
  let lastUserText = '';
  let endedOnce = false; // prevent multiple hang_up finals

  const hang = () => handlers.onHangup && handlers.onHangup();
  const lead = (fields) => handlers.onLead && handlers.onLead(fields);
  const sendSMS = (to) => handlers.onSendSMS && handlers.onSendSMS(to);
  
  const say = async (text, opts={}) => handlers.onSay && handlers.onSay(text, opts);

  // Keep only the first question (or first sentence)
  function enforceOneQuestion(s) {
    if (!s) return s;
    const q = s.indexOf('?'); if (q !== -1) return s.slice(0, q + 1).trim();
    const dot = s.indexOf('.'); if (dot !== -1) return s.slice(0, dot + 1).trim();
    return s.split('\n')[0].slice(0, 240).trim();
  }

  const run = async (userText) => {
    convo.push({ role: 'user', content: userText });
    lastUserText = userText || '';
    
    // Get caller number for dynamic context
    const callerNumber = options.getCallerNumber ? options.getCallerNumber() : null;
    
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
          const callerSaysDone = /\b(no( thanks)?|nothing else|that('s| is) all|we('re| are) good|all set|bye|goodbye|thanks,? (bye|goodbye)|thank you)\b/i.test(lastUserText || '');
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
    
    // Check if this is a goodbye message that needs hang_up
    const isGoodbyeMessage = text && /\b(thanks for calling|we'?ll follow up shortly|goodbye|have a (great|good|nice) day)\b/i.test(text);
    const callerSaidGoodbye = /\b(no( thanks)?|nothing else|that('s| is) all|we('re| are) good|all set|bye|goodbye|thanks,? (bye|goodbye)|thank you)\b/i.test(lastUserText || '');
    const currentLeadState = getLeadState();
    const hasBasicInfo = !!(currentLeadState.name && currentLeadState.email);
    
    if (text) {
      convo.push({ role: 'assistant', content: text });
      
      // If this is a goodbye message and we have basic info, say it as final and hang up
      if (isGoodbyeMessage && hasBasicInfo && callerSaidGoodbye && !endedOnce) {
        endedOnce = true;
        await say(text, { final: true });
        // Add a 1-second delay before hanging up
        await new Promise(resolve => setTimeout(resolve, 1000));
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
