import twilio from 'twilio';

export default function twilioWebhook(req, res) {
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
