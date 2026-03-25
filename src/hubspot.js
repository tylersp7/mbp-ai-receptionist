/**
 * HubSpot Integration Module
 *
 * Creates contacts and deals in HubSpot when leads are captured during calls.
 * Uses HubSpot's v3 API directly (no SDK dependency).
 *
 * @fileoverview HubSpot CRM lead creation
 */

import { withRetry, retryConfigs } from './utils/retryHandler.js';

const HUBSPOT_BASE = 'https://api.hubapi.com';

/**
 * Make an authenticated HubSpot API request
 */
async function hubspotRequest(path, method = 'GET', body = null) {
  const token = process.env.HUBSPOT_ACCESS_TOKEN;
  if (!token) {
    console.warn('[HubSpot] No HUBSPOT_ACCESS_TOKEN set, skipping');
    return null;
  }

  const options = {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  };
  if (body) options.body = JSON.stringify(body);

  const res = await fetch(`${HUBSPOT_BASE}${path}`, options);
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`HubSpot ${method} ${path} failed (${res.status}): ${err}`);
  }
  return res.json();
}

/**
 * Search for existing contact by email
 */
async function findContactByEmail(email) {
  try {
    const result = await hubspotRequest('/crm/v3/objects/contacts/search', 'POST', {
      filterGroups: [{
        filters: [{
          propertyName: 'email',
          operator: 'EQ',
          value: email
        }]
      }],
      limit: 1
    });
    return result?.results?.[0] || null;
  } catch (e) {
    console.error('[HubSpot] Contact search error:', e.message);
    return null;
  }
}

/**
 * Create or update a HubSpot contact and deal from call lead data
 *
 * @param {Object} lead - Lead data from the call
 * @param {string} lead.name - Caller name
 * @param {string} lead.email - Caller email
 * @param {string} lead.company - Company name
 * @param {string} lead.phone - Phone number
 * @param {string} lead.intent - Service intent (bookkeeping/catchup/both)
 * @param {string} callSummary - AI-generated call summary
 * @returns {Object|null} Created/updated contact and deal IDs
 */
export async function createLeadInHubSpot(lead, callSummary = '', { pipeline = 'default' } = {}) {
  if (!process.env.HUBSPOT_ACCESS_TOKEN) {
    console.log('[HubSpot] Skipping — no access token configured');
    return null;
  }

  if (!lead.email) {
    console.log('[HubSpot] Skipping — no email captured');
    return null;
  }

  try {
    return await withRetry(async () => {
      // 1. Find or create contact
      let contact = await findContactByEmail(lead.email);
      let contactId;

      const contactProps = {
        email: lead.email,
        ...(lead.name && { firstname: lead.name.split(' ')[0], lastname: lead.name.split(' ').slice(1).join(' ') || '' }),
        ...(lead.phone && { phone: lead.phone }),
        ...(lead.company && { company: lead.company }),
        lead_source: 'AI Receptionist',
      };

      if (contact) {
        // Update existing contact
        contactId = contact.id;
        await hubspotRequest(`/crm/v3/objects/contacts/${contactId}`, 'PATCH', {
          properties: contactProps
        });
        console.log('[HubSpot] Updated existing contact:', contactId);
      } else {
        // Create new contact
        const created = await hubspotRequest('/crm/v3/objects/contacts', 'POST', {
          properties: contactProps
        });
        contactId = created.id;
        console.log('[HubSpot] Created new contact:', contactId);
      }

      // 2. Create deal
      const intentLabel = {
        bookkeeping: 'Monthly Bookkeeping',
        catchup: 'Catch-Up/Clean-Up Project',
        both: 'Bookkeeping + Catch-Up'
      }[lead.intent] || 'Bookkeeping Inquiry';

      const dealName = `${lead.name || 'Unknown'} — ${intentLabel}`;
      const deal = await hubspotRequest('/crm/v3/objects/deals', 'POST', {
        properties: {
          dealname: dealName,
          pipeline,
          dealstage: 'appointmentscheduled',
          lead_source: 'AI Receptionist',
          description: `Source: Inbound phone call\nIntent: ${lead.intent || 'unknown'}\nCompany: ${lead.company || 'unknown'}`,
        }
      });
      console.log('[HubSpot] Created deal:', deal.id);

      // 3. Associate contact with deal
      await hubspotRequest(
        `/crm/v3/objects/deals/${deal.id}/associations/contacts/${contactId}/deal_to_contact`,
        'PUT'
      );
      console.log('[HubSpot] Associated contact', contactId, 'with deal', deal.id);

      // 4. Add call summary as a note
      if (callSummary) {
        const note = await hubspotRequest('/crm/v3/objects/notes', 'POST', {
          properties: {
            hs_note_body: `<h3>AI Receptionist Call Summary</h3><p>${callSummary.replace(/\n/g, '<br>')}</p>`,
            hs_timestamp: new Date().toISOString(),
          }
        });
        // Associate note with deal
        await hubspotRequest(
          `/crm/v3/objects/notes/${note.id}/associations/deals/${deal.id}/note_to_deal`,
          'PUT'
        );
        console.log('[HubSpot] Added call summary note');
      }

      return { contactId, dealId: deal.id };
    }, { maxAttempts: 2, initialDelay: 1000, shouldRetry: (e) => e.message?.includes('429') });

  } catch (e) {
    console.error('[HubSpot] Lead creation failed (non-fatal):', e.message);
    return null;
  }
}
