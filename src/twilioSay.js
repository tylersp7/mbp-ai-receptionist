import twilio from 'twilio';
import { dequeueSay } from './session.js';

export default function twilioSay(req, res) {
  const callSid = req.body?.sid || req.query?.sid;
  const VoiceResponse = twilio.twiml.VoiceResponse;
  const isFinal = req.query?.final === '1' || req.body?.final === '1';
  const twiml = new VoiceResponse();

  const text = (callSid && dequeueSay(callSid)) || 'One moment, please.';
  twiml.say({ voice: 'Polly.Joanna' }, text);

  // Re-open the media stream for the next turn
  if (isFinal) {
    twiml.hangup();
  } else {
    const connect = twiml.connect();
    connect.stream({ url: process.env.PUBLIC_WS_URL });
  }

  res.type('text/xml').send(twiml.toString());
}

