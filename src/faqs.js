import { FAQS_SBS } from './faqs-sbs.js';

// Tailored FAQs compiled from site pages (services, who we serve, pricing, contact).
export const FAQS = [
  {
    q: 'What services do you offer?',
    a: 'Monthly bookkeeping and reconciliation, financial reports, remote/virtual service across the U.S., plus catch-up/clean-up projects for backlogs.'
  },
  {
    q: 'Who do you serve?',
    a: 'Small businesses and newer/startup companies; examples include digital marketers, Airbnb hosts, online course creators, and business coaches. U.S. clients only.'
  },
  {
    q: 'Do you use QuickBooks?',
    a: 'Yes. We specialize in QuickBooks Online—setup, monthly categorization, and reporting.'
  },
  {
    q: 'How much does it cost?',
    a: 'Transparent flat-rate pricing. Typical tiers: about $95/mo (up to ~100 transactions), ~$140/mo (up to ~200), and higher tiers as volume increases. Catch-up projects are quoted.'
  },
  {
    q: 'How do I book?',
    a: 'We can text or email you our booking link now, or you can visit the website to pick a time that works.'
  },
  {
    q: 'Where are you based and hours?',
    a: 'Windsor, Colorado. Typical contact window weekdays (MST). Phone and email are published on the site.'
  },
  {
    q: 'Sales/Spam handling',
    a: 'If the caller is selling services, is an AI/robocall, or asks for “the owner,” Morgan will end the call politely and hang up.'
  }
];

export function getFaqs(tenantId) {
  if (tenantId === 'sbs') return FAQS_SBS;
  return FAQS; // default = MBP
}
