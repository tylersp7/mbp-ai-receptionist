/**
 * Twilio Voicemail Fallback
 *
 * Serves as the fallback URL when the main receptionist is down.
 * Plays a greeting and records a voicemail.
 *
 * Configure as Voice Fallback URL in Twilio:
 * https://receptionist.smartfinancealerts.com/twilio/fallback
 *
 * @fileoverview Voicemail fallback for service outages
 */

import twilio from 'twilio';

export default function twilioFallback(req, res) {
  const VoiceResponse = twilio.twiml.VoiceResponse;
  const twiml = new VoiceResponse();

  const voice = process.env.TTS_VOICE || 'Google.en-US-Journey-F';

  twiml.say({ voice },
    "Thank you for calling. We're unable to connect you to our receptionist right now. " +
    "Please leave your name, phone number, and a brief message, and we'll get back to you as soon as possible."
  );

  twiml.record({
    maxLength: 120,
    action: '/twilio/fallback-complete',
    transcribe: true,
    transcribeCallback: '/twilio/fallback-transcription',
    playBeep: true,
  });

  // If caller doesn't leave a message
  twiml.say({ voice }, "We didn't receive a message. Please try again later. Goodbye.");
  twiml.hangup();

  res.type('text/xml').send(twiml.toString());
}

/**
 * Handle completed voicemail recording
 */
export function twilioFallbackComplete(req, res) {
  const VoiceResponse = twilio.twiml.VoiceResponse;
  const twiml = new VoiceResponse();
  const voice = process.env.TTS_VOICE || 'Google.en-US-Journey-F';

  twiml.say({ voice }, "Thank you for your message. We'll get back to you shortly. Goodbye.");
  twiml.hangup();

  // Log the recording URL
  console.log('[Voicemail] Recording:', req.body?.RecordingUrl, 'From:', req.body?.From);

  res.type('text/xml').send(twiml.toString());
}
