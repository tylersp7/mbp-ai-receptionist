import { OpenAI } from 'openai';
import { SYSTEM_PROMPT } from './prompts.js';
import { FAQS } from './faqs.js';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

export function makeLLM(handlers, options = {}) {
  const state = { started: false };
  // Use shared convo ref from session so it survives stream reconnects
  let convo = options.convoRef || [];

  const hang = () => handlers.onHangup && handlers.onHangup();
  const requestHangup = (text) => handlers.onRequestHangup && handlers.onRequestHangup(text);
  const lead = (fields) => handlers.onLead && handlers.onLead(fields);
  const sendSMS = (to) => handlers.onSendSMS && handlers.onSendSMS(to);
  
  const say = async (text, opts={}) => handlers.onSay && handlers.onSay(text, opts);

  // Keep only the first question (or first sentence) so the bot never asks multiple at once
  function enforceOneQuestion(s) {
    if (!s) return s;
    const q = s.indexOf('?');
    if (q !== -1) return s.slice(0, q + 1).trim();
    const dot = s.indexOf('.');
    if (dot !== -1) return s.slice(0, dot + 1).trim();
    return s.split('\n')[0].slice(0, 240).trim();
  }  

  const run = async (userText) => {
    convo.push({ role: 'user', content: userText });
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

    const res = await openai.chat.completions.create({
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      temperature: Number(process.env.OPENAI_TEMPERATURE || 0.5),
      messages: [
        { role: 'system', content: SYSTEM_PROMPT(FAQS) },
        ...convo
      ],
      tools: toolSpec,
      tool_choice: 'auto'
    });

    const msg = res.choices[0].message;
    let didSendSMS = false;
    if (msg.tool_calls && msg.tool_calls.length) {
      for (const call of msg.tool_calls) {
        if (call.function.name === 'lead_capture') {
          try { lead(JSON.parse(call.function.arguments)); } catch {}
        }
        if (call.function.name === 'send_booking_sms') {
          try { const { to } = JSON.parse(call.function.arguments); sendSMS(to); didSendSMS = true; } catch {}
        }
        if (call.function.name === 'hang_up') {
          const line = 'Thanks, we’re not interested. Please remove us from your list. Goodbye.';
          convo.push({ role: 'assistant', content: line });
          await say(line, { final: true });  // speak and hang up in one TwiML
          return hang();
        }
      }
    }

    let text = enforceOneQuestion(msg.content?.trim());
    if (!text && didSendSMS) {
      text = 'Just sent you the booking link by text. Is there anything else I can help you with?';
    }
    if (text) {
      convo.push({ role: 'assistant', content: text });
      await say(text);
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
