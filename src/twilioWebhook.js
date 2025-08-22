import twilio from 'twilio';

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


  const VoiceResponse = twilio.twiml.VoiceResponse;
  const twiml = new VoiceResponse();
  const connect = twiml.connect();
  const stream = connect.stream({ url: process.env.PUBLIC_WS_URL });
  // Make caller number available in the WS "start" event
  stream.parameter({ name: 'from', value: req.body?.From || '' });

  // Optional: short filler while stream handshakes
  //twiml.say({ voice: 'Polly.Joanna' }, `Hello. Please hold a moment for our receptionist.`);

  res.type('text/xml').send(twiml.toString());
}
