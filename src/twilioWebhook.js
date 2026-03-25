import twilio from 'twilio';
import { getTenant, isAfterHours } from './tenants.js';

export default function twilioWebhook(req, res) {
  // Verify the request signature (security)
  const signature = req.headers['x-twilio-signature'];
  const ok = twilio.validateRequest(
    process.env.TWILIO_AUTH_TOKEN,
    signature,
    `${process.env.PUBLIC_BASE_URL}/twilio/voice`,
    req.body
  );
  if (!ok) return res.status(403).send('Invalid signature');

  // Look up tenant from the Twilio To number
  const toNumber = req.body?.To || '';
  const tenant = getTenant(toNumber);
  const afterHours = isAfterHours(tenant);
  console.log(`[Tenant] Routed call to ${tenant.name} (${tenant.id}) via ${toNumber}${afterHours ? ' [AFTER HOURS]' : ''}`);

  // Start call recording via REST API (non-blocking)
  if (process.env.ENABLE_RECORDING !== 'false' && req.body?.CallSid) {
    startRecording(req.body.CallSid).catch(e =>
      console.error('[Recording] Failed to start:', e.message)
    );
  }

  const VoiceResponse = twilio.twiml.VoiceResponse;
  const twiml = new VoiceResponse();

  const connect = twiml.connect();
  const stream = connect.stream({ url: process.env.PUBLIC_WS_URL });
  // Make caller number and tenant info available in the WS "start" event
  stream.parameter({ name: 'from', value: req.body?.From || '' });
  stream.parameter({ name: 'tenantId', value: tenant.id });
  stream.parameter({ name: 'afterHours', value: afterHours ? '1' : '0' });

  res.type('text/xml').send(twiml.toString());
}

/**
 * Start call recording via Twilio REST API
 */
async function startRecording(callSid) {
  const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
  const recording = await client.calls(callSid).recordings.create({
    recordingChannels: 'dual',
    recordingStatusCallback: `${process.env.PUBLIC_BASE_URL}/twilio/recording-status`,
    recordingStatusCallbackEvent: ['completed'],
  });
  console.log('[Recording] Started:', recording.sid, 'for call:', callSid);
}
