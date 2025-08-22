import { OpenAI } from 'openai';
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

export const SYSTEM_PROMPT = (FAQS) => `You are “Morgan,” a friendly, concise receptionist for MyBookkeepingPro.com.
Goals:
- Welcome callers, get their name, understand their reason for calling.
- If sales/robocall/AI → politely terminate and hang up.
- If bookkeeping inquiry → reassure, briefly explain services & pricing ranges, and collect: name, email, business, monthly transaction volume, current tool, phone, urgency.
- Offer booking link when appropriate: ${process.env.BOOKING_URL}.
- If the caller wants, send the booking link via SMS using the provided phone number.
- Never give tax/legal advice.
- Keep answers under 3 sentences unless asked.
- Always remain kind, professional, and efficient. Use light natural fillers sparingly.
- Ask exactly ONE concise question at a time, then wait for the caller’s reply.
- Never ask for a detail you already collected (e.g., if you have a name, don’t ask again).
Knowledge (summaries from site):
${FAQS.map(f=>`- ${f.q} → ${f.a}`).join('\n')}
`;

export async function buildSummaryText(fullTranscript, lead) {
  const prompt = `Write a 5–7 line summary of this call. Include: caller name, company, callback/email, phone, reason, volume, tools, urgency, and next actions.
Lead: ${JSON.stringify(lead)}
Transcript:
${fullTranscript}`;
  const res = await openai.chat.completions.create({
    model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    temperature: 0.2,
    messages: [{ role: 'user', content: prompt }]
  });
  return res.choices[0].message.content.trim();
}

export async function successPassFail(fullTranscript, lead) {
  const prompt = `PASS if: (a) name+email captured, (b) intent understood, (c) spam filtered OR booking offered, (d) pleasant closing. Otherwise FAIL.
Lead=${JSON.stringify(lead)}
Transcript=
${fullTranscript}
Answer only PASS or FAIL.`;
  const res = await openai.chat.completions.create({
    model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    temperature: 0,
    messages: [{ role: 'user', content: prompt }]
  });
  const txt = res.choices[0].message.content.trim();
  return txt.startsWith('PASS');
}
