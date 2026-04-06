import twilio from 'twilio';

export default function twilioHangup(_req, res) {
  const VoiceResponse = twilio.twiml.VoiceResponse;
  const twiml = new VoiceResponse();
  twiml.say({ voice: 'Polly.Joanna' }, 'Goodbye.');
  twiml.hangup();
  res.type('text/xml').send(twiml.toString());
}
