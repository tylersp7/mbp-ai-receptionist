/**
 * Twilio Request Signature Validation Middleware
 *
 * Validates that incoming requests are genuinely from Twilio by checking the
 * X-Twilio-Signature header against a computed HMAC of the request URL and body,
 * using the account's auth token as the signing key.
 *
 * @see https://www.twilio.com/docs/usage/security#validating-requests
 * @fileoverview Express middleware for Twilio webhook authentication
 */

import twilio from 'twilio';

/**
 * Express middleware that rejects requests without a valid Twilio signature.
 *
 * Computes the expected signature from PUBLIC_BASE_URL + request path, the
 * parsed body params, and the TWILIO_AUTH_TOKEN. Requests that fail
 * validation receive a 403 response.
 *
 * Usage:
 *   app.post('/twilio/voice', validateTwilioSignature, handler);
 *
 * Environment variables required:
 *   - TWILIO_AUTH_TOKEN  (account auth token used as HMAC key)
 *   - PUBLIC_BASE_URL    (the canonical base URL Twilio is configured to call)
 *
 * @param {import('express').Request}  req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
export function validateTwilioSignature(req, res, next) {
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  if (!authToken) {
    console.error('[TwilioAuth] TWILIO_AUTH_TOKEN is not set — rejecting request');
    return res.status(500).send('Server misconfigured');
  }

  const signature = req.headers['x-twilio-signature'];
  if (!signature) {
    console.warn('[TwilioAuth] Missing X-Twilio-Signature header');
    return res.status(403).send('Missing signature');
  }

  // Reconstruct the full URL that Twilio signed against
  const url = `${process.env.PUBLIC_BASE_URL}${req.originalUrl}`;

  const isValid = twilio.validateRequest(
    authToken,
    signature,
    url,
    req.body || {}
  );

  if (!isValid) {
    console.warn('[TwilioAuth] Invalid signature for', req.originalUrl);
    return res.status(403).send('Invalid signature');
  }

  next();
}
