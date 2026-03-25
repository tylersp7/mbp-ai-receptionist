import twilio from 'twilio';
import { dequeueSay, getSession } from './session.js';

export default function twilioSay(req, res) {
  // Be flexible about where CallSid arrives from
  const callSid = req.query?.sid || req.body?.CallSid || req.body?.sid;

  const VoiceResponse = twilio.twiml.VoiceResponse;
  const isFinal = req.query?.final === '1' || req.body?.final === '1';
  const twiml = new VoiceResponse();

  const text = (callSid && dequeueSay(callSid)) || 'One moment, please.';
  // Use Google WaveNet for more natural-sounding voice
  // Phase 2: Replace with Cartesia Sonic-3 streaming TTS (40ms latency)
  const voice = process.env.TTS_VOICE || 'Google.en-US-Journey-F';
  twiml.say({ voice }, text);

  if (isFinal) {
    // Add a 1-second pause before hanging up to let the goodbye message complete
    twiml.pause({ length: 1 });
    twiml.hangup();
  } else {
    const connect = twiml.connect();
    const stream = connect.stream({ url: process.env.PUBLIC_WS_URL });

    // Optional: re-send caller number as a custom parameter on each turn
    try {
      const s = callSid ? getSession(callSid) : null;
      if (s?.callerNumber) {
        stream.parameter({ name: 'from', value: s.callerNumber });
      }
    } catch { /* no-op */ }
  }

  res.type('text/xml').send(twiml.toString());
}