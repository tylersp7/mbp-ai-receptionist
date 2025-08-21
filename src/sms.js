import twilio from 'twilio';

const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);

export async function sendSMS({ to, body }) {
  if (!process.env.TWILIO_MESSAGING_FROM) {
    console.warn('TWILIO_MESSAGING_FROM not set; skipping SMS');
    return;
  }
  try {
    const res = await client.messages.create({
      from: process.env.TWILIO_MESSAGING_FROM,
      to,
      body
    });
    console.log('[SMS sent]', res.sid);
  } catch (e) {
    console.error('SMS error', e);
  }
}
