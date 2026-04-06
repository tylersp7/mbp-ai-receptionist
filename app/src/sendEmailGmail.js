import nodemailer from 'nodemailer';
import { withRetry, retryConfigs } from './utils/retryHandler.js';

function buildTransport() {
  // Prefer OAuth2 if full set provided
  if (process.env.GMAIL_CLIENT_ID && process.env.GMAIL_CLIENT_SECRET && process.env.GMAIL_REFRESH_TOKEN && process.env.GMAIL_USER) {
    return nodemailer.createTransport({
      service: 'gmail',
      auth: {
        type: 'OAuth2',
        user: process.env.GMAIL_USER,
        clientId: process.env.GMAIL_CLIENT_ID,
        clientSecret: process.env.GMAIL_CLIENT_SECRET,
        refreshToken: process.env.GMAIL_REFRESH_TOKEN
      }
    });
  }
  // Fallback to App Password if provided
  if (process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD) {
    return nodemailer.createTransport({
      service: 'gmail',
      auth: {
        type: 'login',
        user: process.env.GMAIL_USER,
        pass: process.env.GMAIL_APP_PASSWORD
      }
    });
  }
  throw new Error('No Gmail credentials found. Provide OAuth2 or App Password envs.');
}

let transporter;
function ensureTransport() { if (!transporter) transporter = buildTransport(); return transporter; }
 
export async function sendEmail({ subject, html, to }) {
  if (process.env.DISABLE_EMAIL === 'true') {
    console.warn('[email] disabled via env'); return null;
  }
  
  try {
    const t = ensureTransport();
    
    return await withRetry(
      () => t.sendMail({
        from: process.env.GMAIL_USER,
        to: to || process.env.EMAIL_TO,
        subject: subject.slice(0, 200), // Limit subject length
        html: html.slice(0, 500000), // Limit email size to 500KB
        textEncoding: 'base64'
      }),
      retryConfigs.email
    );
  } catch (e) {
    console.error('[email] send error (non-fatal)', e);
    // Log critical email failures for monitoring
    if (e.code === 'EAUTH') {
      console.error('[email] Authentication failed - check Gmail credentials');
    }
    return null;
  }
}
