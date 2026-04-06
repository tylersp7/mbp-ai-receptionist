import twilio from 'twilio';
import { withRetry, retryConfigs } from './utils/retryHandler.js';
import { sanitize } from './utils/sanitizer.js';

const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);

export async function sendSMS({ to, body }) {
  if (!process.env.TWILIO_MESSAGING_FROM) {
    console.warn('TWILIO_MESSAGING_FROM not set; skipping SMS');
    return;
  }
  
  // Sanitize phone number
  const sanitizedTo = sanitize.phone(to);
  if (!sanitizedTo) {
    console.error('[SMS] Invalid phone number:', to);
    throw new Error('Invalid phone number format');
  }
  
  try {
    const res = await withRetry(
      () => client.messages.create({
        from: process.env.TWILIO_MESSAGING_FROM,
        to: sanitizedTo,
        body: body.slice(0, 1600) // SMS character limit
      }),
      retryConfigs.twilio
    );
    console.log('[SMS sent]', res.sid, 'to:', sanitizedTo);
    return res;
  } catch (e) {
    console.error('SMS error', e);
    // Re-throw for proper error handling upstream
    throw e;
  }
}
