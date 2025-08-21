import twilio from 'twilio';

export default function twilioWebhook(req, res) {
  const VoiceResponse = twilio.twiml.VoiceResponse;
  const twiml = new VoiceResponse();
  const connect = twiml.connect();
  connect.stream({ url: process.env.PUBLIC_WS_URL });

  // Optional: short filler while stream handshakes
  //twiml.say({ voice: 'Polly.Joanna' }, `Hello. Please hold a moment for our receptionist.`);

  res.type('text/xml').send(twiml.toString());
}
