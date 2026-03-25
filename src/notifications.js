/**
 * Notification Module — WhatsApp and other real-time alerts
 *
 * Sends instant notifications when leads are captured during calls.
 * Uses WAHA on beastmode-vps-ts via SSH tunnel.
 *
 * @fileoverview Real-time lead notifications
 */

/**
 * Send a WhatsApp notification about a new lead.
 * Calls wa-notify.sh on the Mac Mini via the receptionist's environment.
 * Falls back silently if notifications aren't configured.
 *
 * @param {Object} lead - Lead data
 * @param {string} tenantName - Business name for context
 * @param {boolean} pass - Whether the call passed quality check
 */
export async function notifyNewLead(lead, tenantName = 'Unknown Business', pass = false) {
  const webhookUrl = process.env.NOTIFICATION_WEBHOOK_URL;
  if (!webhookUrl) {
    // No webhook configured — skip silently
    return;
  }

  try {
    const emoji = pass ? '✅' : '⚠️';
    const message = [
      `${emoji} *New Lead (${tenantName})*`,
      '',
      `Name: ${lead.name || 'unknown'}`,
      `Email: ${lead.email || 'unknown'}`,
      `Phone: ${lead.phone || 'unknown'}`,
      `Intent: ${lead.intent || 'unknown'}`,
      lead.company ? `Company: ${lead.company}` : null,
      '',
      pass ? 'Call passed — lead captured successfully' : 'Call needs review',
    ].filter(Boolean).join('\n');

    await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: message }),
      signal: AbortSignal.timeout(10000),
    });

    console.log('[Notification] WhatsApp lead alert sent for', lead.name);
  } catch (e) {
    console.error('[Notification] Failed to send (non-fatal):', e.message);
  }
}
