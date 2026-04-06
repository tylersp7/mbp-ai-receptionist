/**
 * Multi-Tenant Configuration
 * Routes calls to the correct business config based on the Twilio To number.
 *
 * @fileoverview Tenant lookup and business-hours helpers
 */

const tenants = {
  // My Bookkeeping Pro (existing business)
  '+18663761989': {
    id: 'mbp',
    name: 'My Bookkeeping Pro',
    receptionist: 'Morgan',
    bookingUrl: process.env.MBP_BOOKING_URL || process.env.BOOKING_URL || 'https://mybookkeepingpro.com/contact/',
    emailTo: process.env.MBP_EMAIL_TO || process.env.EMAIL_TO,
    hubspotPipeline: 'default',
    timezone: 'America/Denver',
    businessHours: { start: 8, end: 17, days: [1, 2, 3, 4, 5] }, // Mon-Fri 8am-5pm MST
    faqs: 'mbp',
  },
};

// Allow SBS number to be configured via env var
const sbsNumber = process.env.SBS_TWILIO_NUMBER;
if (sbsNumber) {
  tenants[sbsNumber] = {
    id: 'sbs',
    name: 'Sparks Business Solutions',
    receptionist: 'Morgan',
    bookingUrl: process.env.SBS_BOOKING_URL || 'https://sparksbusinesssolutions.com/contact/',
    emailTo: process.env.SBS_EMAIL_TO || process.env.EMAIL_TO,
    hubspotPipeline: 'default',
    timezone: 'America/Denver',
    businessHours: { start: 8, end: 17, days: [1, 2, 3, 4, 5] },
    faqs: 'sbs',
  };
}

// Default tenant (fallback)
const defaultTenant = tenants['+18663761989'];

export function getTenant(toNumber) {
  // Strip any formatting, match against keys
  const cleaned = toNumber?.replace(/[^+\d]/g, '');
  return tenants[cleaned] || defaultTenant;
}

export function isAfterHours(tenant) {
  const now = new Date();
  // Convert to tenant timezone
  const options = { timeZone: tenant.timezone, hour: 'numeric', minute: 'numeric' };
  const timeStr = now.toLocaleString('en-US', options);
  const hour = parseInt(timeStr);
  const dayOptions = { timeZone: tenant.timezone, weekday: 'short' };
  const day = now.toLocaleString('en-US', dayOptions);
  const dayNum = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(day);

  return !tenant.businessHours.days.includes(dayNum) ||
         hour < tenant.businessHours.start ||
         hour >= tenant.businessHours.end;
}

export { tenants, defaultTenant };
