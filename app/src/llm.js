/**
 * LLM Integration Module - AI Conversation Processing (Anthropic Claude)
 *
 * Handles all Claude integration for the AI receptionist system.
 * Processes conversations, extracts structured data using tool use,
 * and maintains conversation context across call interruptions.
 *
 * @fileoverview Anthropic Claude integration and conversation management
 */

import Anthropic from '@anthropic-ai/sdk';
import { SYSTEM_PROMPT } from './prompts.js';
import { FAQS, getFaqs } from './faqs.js';
import { withRetry, retryConfigs } from './utils/retryHandler.js';
import { CircuitBreaker } from './utils/circuitBreaker.js';

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const llmCircuit = new CircuitBreaker(5, 20000, 30000);

/**
 * LLM Factory Function
 *
 * Creates a stateful LLM instance for a single call conversation.
 */
export function makeLLM(handlers, options = {}) {
  const state = { started: false };
  let convo = options.convoRef || [];

  const getLeadState = () => options.getLeadData ? options.getLeadData() : { name: null, email: null, company: null, phone: null, intent: null };
  const isBookingDelivered = () => options.isBookingDelivered ? options.isBookingDelivered() : false;
  const markBookingDelivered = () => options.markBookingDelivered && options.markBookingDelivered();

  let lastUserText = '';
  let endedOnce = false;

  const hang = () => handlers.onHangup && handlers.onHangup();
  const lead = (fields) => handlers.onLead && handlers.onLead(fields);
  const sendSMS = (to) => handlers.onSendSMS && handlers.onSendSMS(to);
  const say = async (text, opts={}) => handlers.onSay && handlers.onSay(text, opts);

  /**
   * Truncate response to single question/sentence for natural phone flow
   */
  function enforceOneQuestion(s) {
    if (!s) return s;
    const q = s.indexOf('?');
    if (q !== -1) return s.slice(0, q + 1).trim();
    const dot = s.indexOf('.');
    if (dot !== -1) return s.slice(0, dot + 1).trim();
    return s.split('\n')[0].slice(0, 240).trim();
  }

  /**
   * Claude tool definitions (Anthropic format)
   */
  const tools = [
    {
      name: 'lead_capture',
      description: 'Capture lead fields as they are learned during conversation. Only include fields that were just learned or corrected.',
      input_schema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Caller name' },
          email: { type: 'string', description: 'Caller email address' },
          company: { type: 'string', description: 'Caller company/business name' },
          phone: { type: 'string', description: 'Caller phone number' },
          intent: { type: 'string', description: 'Service intent (e.g. bookkeeping, catchup, both, automation, integration, consulting)' }
        }
      }
    },
    {
      name: 'send_booking_sms',
      description: 'Send SMS with booking link to the caller phone number',
      input_schema: {
        type: 'object',
        properties: {
          to: { type: 'string', description: 'Phone number to send SMS to' }
        },
        required: ['to']
      }
    },
    {
      name: 'hang_up',
      description: 'End the call. Use for spam/sales calls or after completing the conversation flow (name + email + intent captured, booking link offered, caller says goodbye).',
      input_schema: {
        type: 'object',
        properties: {}
      }
    }
  ];

  let lastRunTime = 0;

  const run = async (userText) => {
    const now = Date.now();
    if (now - lastRunTime < 1000) {
      console.log('[LLM] Skipping - called too recently');
      return;
    }
    lastRunTime = now;

    if (userText === '[silence]') {
      console.log('[LLM] Handling silence - continuing conversation');
      userText = '';
    } else {
      convo.push({ role: 'user', content: userText });
    }
    lastUserText = userText || '';

    const callerNumber = options.getCallerNumber ? options.getCallerNumber() : null;

    // Build system prompt with caller context and tenant-specific FAQs
    const tenant = options.tenant || {};
    const tenantFaqs = getFaqs(tenant.id);
    let systemPrompt = SYSTEM_PROMPT(tenantFaqs, tenant);
    if (callerNumber) {
      systemPrompt += `\n\nCALLER CONTEXT:\n- The caller is calling from: ${callerNumber}\n- When asking for phone confirmation, you can reference "the number you're calling from" or mention the specific number.`;
    }

    // Prepare messages for Claude (must alternate user/assistant)
    const claudeMessages = prepareClaudeMessages(convo.slice(-20));

    const res = await llmCircuit.execute(
      () => withRetry(
        () => anthropic.messages.create({
          model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6',
          max_tokens: Number(process.env.ANTHROPIC_MAX_TOKENS || 500),
          system: [{ type: "text", text: systemPrompt, cache_control: { type: "ephemeral" } }],
          messages: claudeMessages,
          tools,
          tool_choice: { type: 'auto' }
        }),
        retryConfigs.anthropic // reuse same retry config
      ),
      // Fallback if Claude is down
      async () => ({
        content: [{ type: 'text', text: "I'm having trouble processing that right now. Could you please repeat that?" }]
      })
    );

    // Log LLM usage for cost tracking
    if (res.usage) {
      console.log(`[LLM-COST] model=${res.model || 'unknown'} input=${res.usage.input_tokens || 0} output=${res.usage.output_tokens || 0} cached=${res.usage.cache_read_input_tokens || 0}`);
    }

    // Process Claude's response (can have multiple content blocks)
    let responseText = '';
    let didSendSMS = false;
    const toolResults = [];

    for (const block of res.content) {
      if (block.type === 'text') {
        responseText = block.text;
      }

      if (block.type === 'tool_use') {
        const toolName = block.name;
        const toolInput = block.input;

        if (toolName === 'lead_capture') {
          try {
            console.log('[Debug] lead_capture raw input:', toolInput);
            const patch = {};
            for (const k of ['name', 'email', 'company', 'phone', 'intent']) {
              const v = toolInput?.[k];
              if (v !== undefined && v !== null && String(v).trim() !== '' && String(v).trim() !== '###-###-####') {
                if (k === 'email' && !v.includes('@')) continue;
                if (k === 'phone' && v.length < 10) continue;
                if (k === 'name') {
                  const nameStr = String(v).trim();
                  if (/^(transmit|submit|commit|permit|admit|omit|emit)$/i.test(nameStr)) continue;
                }
                patch[k] = String(v).trim();
              }
            }
            console.log('[Debug] lead_capture filtered patch:', patch);
            if (Object.keys(patch).length) {
              lead(patch);
              toolResults.push({ tool_use_id: block.id, content: JSON.stringify(patch) });
            }
          } catch (e) {
            console.error('[Debug] lead_capture error:', e);
            toolResults.push({ tool_use_id: block.id, content: JSON.stringify({ error: e.message }) });
          }
        }

        if (toolName === 'send_booking_sms') {
          try {
            const to = toolInput.to;
            if (to && (to.startsWith('+') || /^\d{10,15}$/.test(to.replace(/\D/g, '')))) {
              await sendSMS(to);
              didSendSMS = true;
              markBookingDelivered();
              toolResults.push({ tool_use_id: block.id, content: JSON.stringify({ to, status: 'sent' }) });
            } else {
              console.warn('[SMS] Invalid phone number format, falling back to email:', to);
              markBookingDelivered();
              toolResults.push({ tool_use_id: block.id, content: JSON.stringify({ to, status: 'failed_fallback_to_email' }) });
            }
          } catch (e) {
            console.error('[SMS] Error sending SMS, falling back to email:', e);
            markBookingDelivered();
            const isTrialError = e.code === 21608 || e.message?.includes('unverified');
            const errorType = isTrialError ? 'trial_account_restriction' : 'sms_failed';
            toolResults.push({ tool_use_id: block.id, content: JSON.stringify({ error: errorType, fallback: 'email' }) });
          }
        }

        if (toolName === 'hang_up') {
          const looksLikeOwnerOrSales = /\b(sales|marketing|robocall|auto(?:mated)?|press\s*1|transfer)\b/i.test(lastUserText || '');
          const callerSaysDone = /\b(no( thanks)?|nothing else|that('s| is) all|we('re| are) good|all set|bye|goodbye|thanks,? (bye|goodbye)|thank you|end (call|the call)|hang up)\b/i.test(lastUserText || '');
          const currentLeadState = getLeadState();
          const bookingDelivered = isBookingDelivered();
          const coreCaptured = !!(currentLeadState.name && currentLeadState.email && (currentLeadState.intent || bookingDelivered));
          const okToEnd = looksLikeOwnerOrSales || (coreCaptured && (callerSaysDone || bookingDelivered));

          console.log('[Debug] hang_up attempted:', {
            lastUserText, looksLikeOwnerOrSales, callerSaysDone,
            currentLeadState, bookingDelivered, coreCaptured, okToEnd, endedOnce
          });

          if (!okToEnd || endedOnce) {
            console.log('[Debug] hang_up blocked');
            toolResults.push({ tool_use_id: block.id, content: JSON.stringify({ status: 'blocked', reason: 'conditions not met' }) });
            continue;
          }
          endedOnce = true;
          const line = looksLikeOwnerOrSales
            ? "Thanks, we're not interested. Please remove us from your list. Goodbye."
            : 'Thanks for calling. We\'ll follow up shortly. Goodbye.';
          convo.push({ role: 'assistant', content: line });
          await say(line, { final: true });
          return hang();
        }
      }
    }

    // If tools were called, get a follow-up response with tool results
    if (toolResults.length > 0 && !endedOnce) {
      // Add assistant message with tool use to conversation
      convo.push({ role: 'assistant', content: res.content });

      // Add tool results
      const toolResultMessage = {
        role: 'user',
        content: toolResults.map(tr => ({
          type: 'tool_result',
          tool_use_id: tr.tool_use_id,
          content: tr.content
        }))
      };
      convo.push(toolResultMessage);

      // Get follow-up response
      const followUp = await llmCircuit.execute(
        () => withRetry(
          () => anthropic.messages.create({
            model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6',
            max_tokens: Number(process.env.ANTHROPIC_MAX_TOKENS || 500),
            system: [{ type: "text", text: systemPrompt, cache_control: { type: "ephemeral" } }],
            messages: prepareClaudeMessages(convo.slice(-20)),
            tools,
            tool_choice: { type: 'auto' }
          }),
          retryConfigs.anthropic
        ),
        async () => ({
          content: [{ type: 'text', text: '' }]
        })
      );

      // Log follow-up LLM usage for cost tracking
      if (followUp.usage) {
        console.log(`[LLM-COST] model=${followUp.model || 'unknown'} input=${followUp.usage.input_tokens || 0} output=${followUp.usage.output_tokens || 0} cached=${followUp.usage.cache_read_input_tokens || 0} type=follow-up`);
      }

      // Extract text from follow-up
      for (const block of followUp.content) {
        if (block.type === 'text' && block.text) {
          responseText = block.text;
        }
      }
    }

    let text = enforceOneQuestion(responseText?.trim());

    // Fallback if tools ran but no text response
    if (!text && (didSendSMS || isBookingDelivered())) {
      const lastResult = toolResults[toolResults.length - 1];
      const parsed = lastResult ? JSON.parse(lastResult.content) : {};

      if (didSendSMS && parsed.status === 'sent') {
        text = 'I just texted you the booking link. Is there anything else I can help you with?';
      } else if (parsed.error === 'trial_account_restriction' || parsed.status === 'failed_fallback_to_email' || parsed.fallback === 'email') {
        text = "I'll email you the booking link after our call instead. Is there anything else I can help you with?";
      } else {
        text = "I'll email you the booking link after our call. Is there anything else I can help you with?";
      }
    }

    // Check if caller said goodbye
    const isAskingForDelivery = /\b(text|email|send)\s*(me|please|it)/i.test(lastUserText || '');
    const callerSaidGoodbye = !isAskingForDelivery && /\b(no( thanks)?|nothing else|that('s| is) all|we('re| are) good|all set|bye|goodbye|thanks,? (bye|goodbye)|thank you|end (call|the call)|hang up)\b/i.test(lastUserText || '');
    const currentLeadState = getLeadState();
    const hasBasicInfo = !!(currentLeadState.name && currentLeadState.email);

    if (callerSaidGoodbye && hasBasicInfo && !endedOnce && !isAskingForDelivery) {
      text = 'Perfect—one of our team members will follow up shortly. Goodbye.';
      endedOnce = true;
      convo.push({ role: 'assistant', content: text });
      console.log('[Auto-termination] Delivering goodbye message');
      await say(text, { final: true });
      await new Promise(resolve => setTimeout(resolve, 3500));
      return hang();
    }

    const isGoodbyeMessage = text && /\b(thanks for calling|we'?ll follow up shortly|goodbye|have a (great|good|nice) day|perfect.*(bookkeeper|team member).*follow up|one of our (bookkeepers|team members) will follow up)\b/i.test(text);

    if (text) {
      convo.push({ role: 'assistant', content: text });

      if (isGoodbyeMessage && !endedOnce) {
        endedOnce = true;
        console.log('[Auto-termination] Delivering final goodbye message');
        await say(text, { final: true });
        await new Promise(resolve => setTimeout(resolve, 3500));
        return hang();
      } else {
        await say(text);
      }
    }
  };

  function __setConvo(ref) {
    if (Array.isArray(ref) && ref !== convo) {
      if (convo.length) ref.push(...convo);
      convo = ref;
    }
  }

  return {
    start: async () => {
      if (state.started) return;
      state.started = true;
      const businessName = options.tenant?.name || 'My Bookkeeping Pro';
      const receptionistName = options.tenant?.receptionist || 'Morgan';
      const isAfterHours = options.afterHours || false;
      const greeting = isAfterHours
        ? `Hello, thank you for calling ${businessName}. We're currently outside of business hours, but I'm ${receptionistName} and I'd love to take your information so we can follow up first thing. May I have your name please?`
        : `Hello, thank you for calling ${businessName}. I'm ${receptionistName}. May I have your name please?`;
      convo.push({ role: 'assistant', content: greeting });
      await say(greeting);
    },
    hear: run,
    __setConvo
  };
}

/**
 * Prepare messages for Claude API.
 * Claude requires strict user/assistant alternation.
 * Converts OpenAI-style function messages and handles tool_use content blocks.
 */
function prepareClaudeMessages(messages) {
  const result = [];

  for (const msg of messages) {
    // Skip function role messages (OpenAI legacy format) — these are handled
    // as tool_result blocks in the Claude format
    if (msg.role === 'function') continue;

    // If content is an array (tool_use blocks or tool_result blocks), keep as-is
    if (Array.isArray(msg.content)) {
      result.push(msg);
      continue;
    }

    // Standard text messages
    if (msg.role === 'user' || msg.role === 'assistant') {
      // Claude requires alternating roles — merge consecutive same-role messages
      if (result.length > 0 && result[result.length - 1].role === msg.role) {
        const prev = result[result.length - 1];
        if (typeof prev.content === 'string' && typeof msg.content === 'string') {
          prev.content += '\n' + msg.content;
        }
      } else {
        result.push({ role: msg.role, content: msg.content || '' });
      }
    }
  }

  // Ensure first message is from user (Claude requirement)
  if (result.length > 0 && result[0].role === 'assistant') {
    // The greeting is the first assistant message — this is normal
    // Claude handles this if we send it, but let's ensure it starts with user
    // Only if there's a user message following
  }

  // Ensure we have at least one message
  if (result.length === 0) {
    result.push({ role: 'user', content: '[call connected]' });
  }

  return result;
}
