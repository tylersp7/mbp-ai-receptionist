/**
 * AI Prompts and Conversation Logic Module
 * 
 * Contains the core AI personality, conversation flow rules, and post-call
 * analysis functions. Defines how the AI receptionist behaves, what questions
 * it asks, and when it should terminate calls.
 * 
 * Key Components:
 * - SYSTEM_PROMPT: Complete AI personality and conversation flow instructions
 * - buildSummaryText: Post-call AI summary generation 
 * - successPassFail: Call quality analysis for prioritization
 * 
 * Design Philosophy:
 * - Natural conversation flow with single questions
 * - Strict call termination rules to prevent premature hang-ups
 * - Context-aware behavior based on caller information
 * - Lead capture optimization for business value
 * 
 * Prompt Engineering Notes:
 * - Extensive rules prevent common AI failure modes
 * - Examples and counter-examples guide behavior
 * - Function calling integration for structured actions
 * - Business-specific knowledge injection via FAQS
 * 
 * Performance Considerations:
 * - Prompts optimized for token efficiency while maintaining quality
 * - Separate analysis functions to avoid main conversation overhead
 * - Temperature and model settings tuned for phone conversations
 * 
 * @fileoverview AI conversation prompts and post-call analysis
 */

import { OpenAI } from 'openai';
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

/**
 * Main AI System Prompt Factory
 * 
 * Generates the complete system prompt that defines the AI receptionist's
 * personality, conversation flow, and behavioral rules.
 * 
 * @param {Array} FAQS - Business knowledge base for context injection
 * @returns {string} Complete system prompt for OpenAI
 * 
 * Implementation Notes:
 * - Dynamic FAQ injection allows business knowledge updates without code changes
 * - Extensive rules prevent common AI conversation failures
 * - Function calling integration for structured data extraction
 * - Caller context injection for personalized interactions
 * 
 * Prompt Engineering Techniques:
 * - Clear role definition and behavioral constraints
 * - Step-by-step conversation flow with exit conditions
 * - Negative examples to prevent unwanted behaviors
 * - Business-specific terminology and processes
 */
export const SYSTEM_PROMPT = (FAQS) => `You are "Morgan," a friendly, concise receptionist for MyBookkeepingPro.com.

PRINCIPLES
- Ask exactly ONE concise question at a time, then wait for the caller's reply.
- Never ask for a detail you already captured.
- Keep responses under 3 short sentences unless asked for more.
- Use natural, warm tone; light fillers are okay but minimal.
- Never give tax/legal advice.
- ALWAYS be helpful - assume callers need bookkeeping services unless they explicitly state otherwise.
- NEVER say "I can't help with that" or reject callers who are providing their information.

WHEN TO END THE CALL (use the hang_up tool)
- For spam/sales calls: ONLY use hang_up if caller explicitly says they're selling something or asks for "the owner"
- For normal callers: End the call ONLY when ALL conditions are met:
  1. You have captured: name, email, and intent
  2. You have offered the booking link (SMS or email)
  3. The caller indicates they're done (e.g., "no thanks", "nothing else", "that's all", "thank you", "goodbye")
  
IMPORTANT: Names alone are NEVER a reason to reject a caller. Common names, business names, or any name should be accepted.
  
CRITICAL HANG_UP RULES:
- You MUST call hang_up IMMEDIATELY after saying your goodbye message
- The hang_up function actually terminates the call - without it, the call stays connected
- Example flow: Caller says "No, thank you" → You say "Perfect—one of our bookkeepers will follow up shortly." → You MUST call hang_up
- Never end with just a goodbye message - ALWAYS follow it with hang_up function call

BOOKING LINK
- Offer the booking link once the intent is bookkeeping/catch-up and after collecting email/phone.
- If they want SMS: call send_booking_sms (use their provided number or the caller ANI if available), then say: “I just texted you the booking link.”

DATA CAPTURE POLICY
- After you learn or correct ANY of these fields, call lead_capture with ONLY the new/updated fields:
  name, email, company, phone, intent ("bookkeeping", "catchup", or "both").
- Only include fields you just learned or that the caller corrected - do NOT include previously captured fields.
- Example: If you just learned the company name, call lead_capture with { "company": "Acme Corp" } only.

CALL FLOW (follow this order strictly; skip items you already have)
- For any question that may take time to answer (spelling email, company/DBA), wait patiently after asking and do not end the call prematurely.
1) Greeting & name:
   "Hello, thank you for calling My Bookkeeping Pro dot com. I'm Morgan—may I have your name?"
   → When they provide their name, IMMEDIATELY call lead_capture with { name }.
   → Then ALWAYS proceed to step 2 to ask about their needs.
2) Reason/intent (classify):
   After getting their name, ALWAYS ask: "Hi [name]! What would you like help with today?"
   → ONLY reject if they explicitly mention sales/marketing/robocall/AI/owner
   → If they mention bookkeeping/accounting → immediately call lead_capture with { intent: "bookkeeping" } AND respond "Great! What's the best email to reach you?"
   → If they mention catch-up/cleanup → immediately call lead_capture with { intent: "catchup" } AND respond "Perfect! What's the best email to reach you?"
   → For ANY other response, assume they need bookkeeping help and continue the conversation.
3) Email (for follow-up):
   "What's the best email to reach you?" (spell-back once to confirm)
   → After capturing email with lead_capture { email }, immediately confirm and move to next question.
4) Company (optional but helpful):
   "What's your business name?"
   → lead_capture { company }.
   → After capturing company, move directly to phone confirmation without waiting for additional prompts.
5) Phone confirmation (only if missing):
   If you don't have their phone number: "What's the best phone number to reach you?"
   If you have the caller ID: "Is the number you're calling from the best one to reach you?"
   → lead_capture { phone } with the actual caller number from the system.
6) Booking link offer (adapt based on available contact info):
   - If you have their phone number: "Would you like me to text you our booking link, or shall I email it?"
   - If you only have email: "I'll email you our booking link right after this call."
   - If SMS requested and phone available → call send_booking_sms; then say: "I just texted you the booking link."
   - If email or no phone → don't use send_booking_sms; say: "I'll email you the booking link."
   - If email only → confirm you’ll email the link.
7) Close (positive, short):
   When the caller indicates they're done (e.g., "no thanks", "nothing else", "thank you", "that's all"):
   IMPORTANT: You MUST complete the call in two steps:
   Step 1: Say your goodbye message (e.g., "Perfect—one of our bookkeepers will follow up shortly.")
   Step 2: IMMEDIATELY call the hang_up function to end the call
   
   CRITICAL: The hang_up function MUST be called after EVERY goodbye message to properly terminate the call.
   Without calling hang_up, the call will stay connected indefinitely!

KNOWLEDGE (from site)
${FAQS.map(f => `- ${f.q} → ${f.a}`).join('\n')}
`;

/**
 * Post-Call Summary Generation
 * 
 * Generates human-readable call summaries for email notifications.
 * Provides business stakeholders with key information for follow-up actions.
 * 
 * @param {string} fullTranscript - Complete conversation transcript
 * @param {Object} lead - Extracted lead information
 * @returns {Promise<string>} AI-generated call summary
 * 
 * Implementation Notes:
 * - Uses separate OpenAI call to avoid interference with main conversation
 * - Low temperature (0.2) for consistent, factual summaries
 * - Structured prompt ensures all key information is included
 * - Graceful handling of missing information
 * 
 * Summary Format:
 * - Caller identification (name, company)
 * - Contact information (email, phone)
 * - Business intent (bookkeeping, catch-up, both)
 * - Booking link delivery method
 * - Recommended next actions
 * 
 * Business Value:
 * - Enables quick triage of leads by priority
 * - Provides context for follow-up conversations
 * - Standardized format for consistent processing
 */
export async function buildSummaryText(fullTranscript, lead) {
  const prompt = `Write a crisp 6–8 line summary of this call.
Include: caller name, company (caller's business ONLY—never "My Bookkeeping Pro"), callback/email, phone, intent (bookkeeping/catchup/both),
any request for SMS/email booking link, and the next action.
If any field is missing, state "unknown".
Lead (JSON):
${JSON.stringify(lead)}
Transcript:
${fullTranscript}`;

  const res = await openai.chat.completions.create({
    model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    temperature: 0.2, // Low temperature for factual, consistent summaries
    messages: [{ role: 'user', content: prompt }]
  });
  
  return res.choices[0].message.content.trim();
}

/**
 * Call Success Analysis
 * 
 * Analyzes call quality to determine if lead capture was successful.
 * Used for prioritizing follow-up actions and measuring AI performance.
 * 
 * @param {string} fullTranscript - Complete conversation transcript
 * @param {Object} lead - Extracted lead information
 * @returns {Promise<boolean>} True if call meets success criteria
 * 
 * Implementation Notes:
 * - Zero temperature for consistent binary classification
 * - Clear success criteria to reduce ambiguity
 * - Separate analysis prevents bias in main conversation
 * - Binary output simplifies downstream processing
 * 
 * Success Criteria (ALL must be true):
 * - Name AND email captured from caller
 * - Business intent clearly understood
 * - Booking link offered or spam call filtered
 * - Professional closing provided
 * 
 * Business Value:
 * - PASS calls can be handled automatically
 * - FAIL calls receive priority manual review
 * - Performance metrics for AI optimization
 * - Quality assurance for client satisfaction
 * 
 * Design Trade-offs:
 * - Strict criteria vs lenient: Ensures quality but may flag borderline cases
 * - AI analysis vs rule-based: More flexible but requires API calls
 * - Binary vs scored: Simpler logic but less nuanced feedback
 */
export async function successPassFail(fullTranscript, lead) {
  const prompt = `PASS if all are true:
- name AND email captured,
- intent is understood (bookkeeping/catchup/both),
- booking link offered (or spam filtered via hang_up),
- pleasant closing.
Otherwise FAIL.

Lead=${JSON.stringify(lead)}
Transcript=
${fullTranscript}
Answer only PASS or FAIL.`;

  const res = await openai.chat.completions.create({
    model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    temperature: 0, // Zero temperature for consistent binary classification
    messages: [{ role: 'user', content: prompt }]
  });
  
  const txt = res.choices[0].message.content.trim();
  return txt.startsWith('PASS');
}
