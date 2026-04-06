/**
 * Database Module — Persistent call history and lead storage
 *
 * Uses PostgreSQL (available on helper-vps-ts) for production.
 * Falls back to in-memory storage if DATABASE_URL is not set.
 *
 * @fileoverview Call history persistence layer
 */

let pool = null;
let useMemory = false;
const memoryStore = { calls: [], leads: [] };

/**
 * Initialize database connection
 */
export async function initDb() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    console.log('[DB] No DATABASE_URL set — using in-memory storage');
    useMemory = true;
    return;
  }

  try {
    // Dynamic import to avoid requiring pg when not using DB
    const pg = await import('pg');
    pool = new pg.default.Pool({
      connectionString: dbUrl,
      max: 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });

    // Test connection
    const client = await pool.connect();
    await client.query('SELECT 1');
    client.release();

    // Create tables if they don't exist
    await pool.query(`
      CREATE TABLE IF NOT EXISTS calls (
        id SERIAL PRIMARY KEY,
        call_id TEXT UNIQUE NOT NULL,
        caller_number TEXT,
        started_at TIMESTAMPTZ DEFAULT NOW(),
        ended_at TIMESTAMPTZ,
        duration_seconds INTEGER,
        pass BOOLEAN,
        summary TEXT,
        transcript TEXT,
        tenant_id TEXT,
        prompt_variant TEXT,
        recording_url TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS leads (
        id SERIAL PRIMARY KEY,
        call_id TEXT REFERENCES calls(call_id),
        name TEXT,
        email TEXT,
        company TEXT,
        phone TEXT,
        intent TEXT,
        booking_delivered BOOLEAN DEFAULT FALSE,
        hubspot_contact_id TEXT,
        hubspot_deal_id TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_calls_started ON calls(started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_leads_email ON leads(email);
    `);

    console.log('[DB] PostgreSQL connected and tables ready');
  } catch (e) {
    console.error('[DB] PostgreSQL connection failed, falling back to in-memory:', e.message);
    useMemory = true;
  }
}

/**
 * Save a completed call record
 */
export async function saveCall({ callId, callerNumber, startedAt, endedAt, durationSeconds, pass, summary, transcript, tenantId, promptVariant, recordingUrl }) {
  if (useMemory) {
    memoryStore.calls.push({ callId, callerNumber, startedAt, endedAt, durationSeconds, pass, summary, transcript, tenantId, promptVariant, recordingUrl, createdAt: new Date() });
    return;
  }

  try {
    await pool.query(
      `INSERT INTO calls (call_id, caller_number, started_at, ended_at, duration_seconds, pass, summary, transcript, tenant_id, prompt_variant, recording_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (call_id) DO UPDATE SET
         ended_at = EXCLUDED.ended_at,
         duration_seconds = EXCLUDED.duration_seconds,
         pass = EXCLUDED.pass,
         summary = EXCLUDED.summary,
         transcript = EXCLUDED.transcript,
         tenant_id = EXCLUDED.tenant_id,
         prompt_variant = EXCLUDED.prompt_variant,
         recording_url = EXCLUDED.recording_url`,
      [callId, callerNumber, startedAt, endedAt, durationSeconds, pass, summary, transcript, tenantId, promptVariant, recordingUrl]
    );
    console.log('[DB] Call saved:', callId);
  } catch (e) {
    console.error('[DB] Save call error:', e.message);
  }
}

/**
 * Save lead data associated with a call
 */
export async function saveLead({ callId, name, email, company, phone, intent, bookingDelivered, hubspotContactId, hubspotDealId }) {
  if (useMemory) {
    memoryStore.leads.push({ callId, name, email, company, phone, intent, bookingDelivered, hubspotContactId, hubspotDealId, createdAt: new Date() });
    return;
  }

  try {
    await pool.query(
      `INSERT INTO leads (call_id, name, email, company, phone, intent, booking_delivered, hubspot_contact_id, hubspot_deal_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT DO NOTHING`,
      [callId, name, email, company, phone, intent, bookingDelivered, hubspotContactId, hubspotDealId]
    );
    console.log('[DB] Lead saved:', email);
  } catch (e) {
    console.error('[DB] Save lead error:', e.message);
  }
}

/**
 * Get recent calls for analytics
 */
export async function getRecentCalls(limit = 20) {
  if (useMemory) {
    return memoryStore.calls.slice(-limit).reverse();
  }

  try {
    const result = await pool.query(
      `SELECT c.*, l.name, l.email, l.company, l.intent
       FROM calls c
       LEFT JOIN leads l ON c.call_id = l.call_id
       ORDER BY c.started_at DESC
       LIMIT $1`,
      [limit]
    );
    return result.rows;
  } catch (e) {
    console.error('[DB] Get recent calls error:', e.message);
    return [];
  }
}

/**
 * Get call statistics
 */
export async function getCallStats(days = 30) {
  if (useMemory) {
    return { total: memoryStore.calls.length, passed: memoryStore.calls.filter(c => c.pass).length };
  }

  try {
    const result = await pool.query(
      `SELECT
         COUNT(*) as total,
         COUNT(*) FILTER (WHERE pass = true) as passed,
         COUNT(*) FILTER (WHERE pass = false) as failed,
         AVG(duration_seconds) as avg_duration,
         COUNT(DISTINCT l.email) as unique_leads
       FROM calls c
       LEFT JOIN leads l ON c.call_id = l.call_id
       WHERE c.started_at > NOW() - INTERVAL '${days} days'`,
    );
    return result.rows[0];
  } catch (e) {
    console.error('[DB] Get stats error:', e.message);
    return {};
  }
}

/**
 * Graceful shutdown
 */
export async function closeDb() {
  if (pool) {
    await pool.end();
    console.log('[DB] Connection pool closed');
  }
}
