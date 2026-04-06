/**
 * Session Management Module - In-Memory Call State Storage
 * 
 * Manages per-call session data including conversation history, lead information,
 * transcripts, and call state. Provides automatic cleanup to prevent memory leaks
 * and implements capacity limits for production stability.
 * 
 * Architecture:
 * - In-memory storage using Map for O(1) access performance
 * - TTL-based cleanup with activity tracking for efficient memory management
 * - Capacity limits with LRU-style eviction for production safety
 * - Atomic operations for thread-safe access patterns
 * 
 * Design Trade-offs:
 * - In-memory vs persistent: Faster access but data lost on restart
 * - TTL cleanup vs manual: Automatic but may lose active sessions
 * - Global state vs per-connection: Enables WebSocket reconnection recovery
 * 
 * Performance Optimizations:
 * - Map data structure for efficient key-based lookups
 * - Activity-based TTL prevents cleanup of active calls
 * - Batch cleanup operations to minimize performance impact
 * - Warning thresholds for proactive capacity management
 * 
 * Future Improvements:
 * - Could implement Redis for persistence and horizontal scaling
 * - Database storage for long-term analytics and compliance
 * - Session replication for high availability deployments
 * 
 * @fileoverview In-memory session storage with automatic cleanup
 */

// src/session.js

// Global session storage - survives WebSocket reconnections but not server restarts
export const sessions = new Map();

/**
 * Session Capacity Management
 * 
 * These constants control memory usage and prevent resource exhaustion.
 * Values tuned for typical VPS deployments handling moderate call volumes.
 */

// Maximum number of concurrent sessions to prevent memory exhaustion
const MAX_SESSIONS = 1000;

// Warning threshold for proactive monitoring and alerting
const SESSION_WARNING_THRESHOLD = 800;

/**
 * Session Retrieval and Creation
 * 
 * Gets existing session or creates new one with capacity management.
 * Implements lazy initialization with activity tracking for TTL cleanup.
 * 
 * @param {string} callSid - Twilio call SID as unique session identifier
 * @returns {Object} Session object containing all call-related state
 * 
 * Implementation Notes:
 * - Creates session on first access (lazy initialization)
 * - Updates activity timestamp on every access for TTL management
 * - Triggers capacity management when limits approached
 * - Thread-safe through Map operations (single-threaded Node.js)
 * 
 * Session Structure:
 * - sayQueue: Pending TTS messages for Twilio endpoints
 * - greeted: Prevents duplicate greeting messages
 * - convo: OpenAI conversation context (survives reconnections)
 * - transcript: Human-readable conversation log for summaries
 * - summaryTimer: Delayed email sending with cancellation support
 * - lead: Extracted customer information (name, email, etc.)
 * - timestamps: For TTL cleanup and activity monitoring
 * 
 * Performance Considerations:
 * - O(1) Map lookup for session retrieval
 * - Capacity checks only on new session creation
 * - Activity updates are lightweight timestamp assignments
 */
export function getSession(callSid) {
  let s = sessions.get(callSid);
  
  if (!s) {
    // Capacity management - prevent memory exhaustion
    if (sessions.size >= MAX_SESSIONS) {
      console.error('[Session] MAX_SESSIONS limit reached, cleaning old sessions');
      cleanupOldestSessions();
    } else if (sessions.size >= SESSION_WARNING_THRESHOLD) {
      console.warn(`[Session] High session count: ${sessions.size}`);
    }
    
    // Create new session with all required state
    s = {
      sayQueue: [],          // Pending TTS messages for Twilio endpoints
      greeted: false,        // Prevents duplicate greeting on reconnection
      convo: [],            // OpenAI conversation context (shared reference)
      transcript: [],       // Human-readable conversation log for emails
      summaryTimer: null,    // Delayed summary email timer (cancellable)
      summarySent: false,    // Prevents duplicate summary emails
      callerNumber: null,    // Caller's phone number from Twilio
      tenant: null,          // Tenant config for multi-tenant routing
      lead: {               // Extracted lead information
        name: null,
        email: null,
        company: null,
        phone: null,
        intent: null
      },
      bookingDelivered: false, // Tracks if booking link was sent
      createdAt: Date.now(),   // Session creation timestamp
      lastActivity: Date.now(), // Last access timestamp (for TTL cleanup)
    };
    
    sessions.set(callSid, s);
  } else {
    // Update activity timestamp for TTL management
    s.lastActivity = Date.now();
  }
  
  return s;
}

/**
 * TTS Message Queue Management
 * 
 * Manages queued text-to-speech messages for Twilio TwiML endpoints.
 * Uses FIFO queue to ensure messages are spoken in correct order.
 */

/**
 * Enqueue Text for Speech
 * @param {string} callSid - Call session identifier
 * @param {string} text - Text to be spoken via TTS
 */
export function enqueueSay(callSid, text) {
  getSession(callSid).sayQueue.push(text);
}

/**
 * Dequeue Next Speech Text
 * @param {string} callSid - Call session identifier  
 * @returns {string} Next text to speak, or empty string if queue empty
 */
export function dequeueSay(callSid) {
  const s = getSession(callSid);
  return s.sayQueue.shift() || '';
}

/**
 * Call Greeting State Management
 * 
 * Prevents duplicate greeting messages when WebSocket connections reconnect.
 * Critical for maintaining natural conversation flow across network interruptions.
 */

/**
 * Check if Call Has Been Greeted
 * @param {string} callSid - Call session identifier
 * @returns {boolean} True if greeting already sent
 */
export function hasGreeted(callSid) { 
  return !!getSession(callSid).greeted; 
}

/**
 * Mark Call as Greeted
 * @param {string} callSid - Call session identifier
 */
export function setGreeted(callSid) { 
  getSession(callSid).greeted = true; 
}

/**
 * Shared Reference Accessors
 * 
 * Provides direct references to session arrays for shared access patterns.
 * Enables multiple components to access same conversation/transcript data
 * without copying or synchronization issues.
 */

/**
 * Get Conversation Array Reference
 * @param {string} callSid - Call session identifier
 * @returns {Array} Shared conversation history array
 */
export function convoRef(callSid) { 
  return getSession(callSid).convo; 
}

/**
 * Get Transcript Array Reference  
 * @param {string} callSid - Call session identifier
 * @returns {Array} Shared transcript array for email summaries
 */
export function transcriptRef(callSid) { 
  return getSession(callSid).transcript; 
}

/**
 * Post-Call Summary Management
 * 
 * Handles delayed email summary sending with cancellation support.
 * Prevents duplicate summaries while allowing graceful call termination.
 */

/**
 * Cancel Pending Summary Email
 * @param {string} callSid - Call session identifier
 */
export function cancelSummary(callSid) {
  const s = getSession(callSid);
  if (s.summaryTimer) { 
    clearTimeout(s.summaryTimer); 
    s.summaryTimer = null; 
  }
}

/**
 * Schedule Delayed Summary Email  
 * @param {string} callSid - Call session identifier
 * @param {Function} fn - Email generation function to execute
 * @param {number} ms - Delay in milliseconds (default: 20 seconds)
 */
export function scheduleSummary(callSid, fn, ms = 20000) {
  const s = getSession(callSid);
  if (s.summaryTimer) clearTimeout(s.summaryTimer); // Cancel any existing timer
  s.summaryTimer = setTimeout(fn, ms);
}

/**
 * Mark Summary as Sent (prevents duplicates)
 * @param {string} callSid - Call session identifier  
 */
export function markSummarySent(callSid) { 
  getSession(callSid).summarySent = true; 
}

/**
 * Check if Summary Already Sent
 * @param {string} callSid - Call session identifier
 * @returns {boolean} True if summary email already sent
 */
export function wasSummarySent(callSid) { 
  return getSession(callSid).summarySent === true; 
}

/**
 * Lead Data Management
 * 
 * Handles extraction and storage of customer information from conversations.
 * Includes validation and sanitization to ensure data quality.
 */

/**
 * Get Current Lead Data
 * @param {string} callSid - Call session identifier
 * @returns {Object} Lead information object
 */
export function getLeadData(callSid) { 
  return getSession(callSid).lead; 
}

/**
 * Update Lead Data with Validation
 * @param {string} callSid - Call session identifier
 * @param {Object} fields - Lead fields to update
 * @returns {Object} Updated lead data object
 */
export function updateLeadData(callSid, fields) {
  const session = getSession(callSid);
  
  // Validate and sanitize each field before storage
  Object.keys(fields).forEach(key => {
    const value = fields[key];
    // Skip null, undefined, empty strings, and placeholder values
    if (value !== null && 
        value !== undefined && 
        String(value).trim() !== '' && 
        String(value).trim() !== '###-###-####') {
      session.lead[key] = String(value).trim();
    }
  });
  
  return session.lead;
}

/**
 * Caller Number Management
 * 
 * Stores and retrieves caller phone numbers from Twilio call data.
 * Prevents overwrites to preserve original caller identification.
 */

/**
 * Get Stored Caller Number
 * @param {string} callSid - Call session identifier  
 * @returns {string|null} Caller's phone number or null
 */
export function getCallerNumber(callSid) { 
  return getSession(callSid).callerNumber; 
}

/**
 * Set Caller Number (once only)
 * @param {string} callSid - Call session identifier
 * @param {string} number - Caller's phone number
 * @returns {string|null} Stored caller number
 */
export function setCallerNumber(callSid, number) { 
  const session = getSession(callSid);
  
  // Only set if not already stored and number is provided
  if (!session.callerNumber && number) {
    session.callerNumber = number;
    console.log('[Session] Stored caller number:', number);
  }
  
  return session.callerNumber;
}

/**
 * Tenant Management
 *
 * Stores and retrieves the tenant config for a given call session.
 */

/**
 * Get Tenant Config for Call
 * @param {string} callSid - Call session identifier
 * @returns {Object|null} Tenant configuration object
 */
export function getSessionTenant(callSid) {
  return getSession(callSid).tenant;
}

/**
 * Set Tenant Config for Call (once only)
 * @param {string} callSid - Call session identifier
 * @param {Object} tenant - Tenant configuration object
 */
export function setSessionTenant(callSid, tenant) {
  const session = getSession(callSid);
  if (!session.tenant && tenant) {
    session.tenant = tenant;
    console.log('[Session] Stored tenant:', tenant.id, tenant.name);
  }
}

/**
 * Booking Link Delivery Tracking
 * 
 * Tracks whether booking links have been delivered to prevent duplicates
 * and inform call termination logic.
 */

/**
 * Check if Booking Link Delivered
 * @param {string} callSid - Call session identifier
 * @returns {boolean} True if booking link was sent
 */
export function isBookingDelivered(callSid) { 
  return getSession(callSid).bookingDelivered; 
}

/**
 * Mark Booking Link as Delivered  
 * @param {string} callSid - Call session identifier
 */
export function markBookingDelivered(callSid) { 
  getSession(callSid).bookingDelivered = true;
  console.log('[Session] Marked booking delivered for call:', callSid);
}

/**
 * Session Cleanup and Memory Management
 * 
 * Implements both capacity-based and TTL-based cleanup to prevent memory leaks
 * and ensure system stability under varying load conditions.
 */

/**
 * Emergency Cleanup for Capacity Management
 * 
 * Removes oldest sessions when MAX_SESSIONS limit is reached.
 * Uses LRU-style eviction based on last activity timestamps.
 */
function cleanupOldestSessions() {
  // Sort sessions by last activity (oldest first)
  const sortedSessions = Array.from(sessions.entries())
    .sort((a, b) => (a[1].lastActivity || 0) - (b[1].lastActivity || 0));
  
  // Remove oldest 20% of sessions to free capacity
  const toRemove = Math.ceil(sessions.size * 0.2);
  for (let i = 0; i < toRemove && i < sortedSessions.length; i++) {
    const [sid, session] = sortedSessions[i];
    
    // Cancel any pending summary timers before deletion
    if (session.summaryTimer) {
      clearTimeout(session.summaryTimer);
    }
    
    sessions.delete(sid);
    console.log(`[Session] Removed old session: ${sid}`);
  }
}

/**
 * Automatic TTL Cleanup Configuration
 * 
 * Configurable time-based session expiration to handle abandoned calls
 * and long-running sessions that may consume excessive memory.
 */

// Session age limits (configurable via environment variables)
const SESSION_TTL_MS = Number(process.env.SESSION_TTL_MS || 2 * 60 * 60 * 1000); // 2 hours absolute max
const INACTIVE_TTL_MS = Number(process.env.INACTIVE_TTL_MS || 30 * 60 * 1000);    // 30 minutes of inactivity

/**
 * Periodic TTL Cleanup Process
 * 
 * Runs every 5 minutes to clean up expired sessions based on age and inactivity.
 * Uses unref() to prevent keeping Node.js process alive.
 */
setInterval(() => {
  const now = Date.now();
  let cleaned = 0;
  
  // Check each session for expiration criteria
  for (const [sid, s] of sessions.entries()) {
    const age = now - (s.createdAt || 0);
    const inactivity = now - (s.lastActivity || s.createdAt || 0);
    
    // Expire if too old OR inactive for too long
    if (age > SESSION_TTL_MS || inactivity > INACTIVE_TTL_MS) {
      // Cancel any pending summary timers to prevent leaks
      if (s.summaryTimer) {
        clearTimeout(s.summaryTimer);
      }
      
      sessions.delete(sid);
      cleaned++;
    }
  }
  
  // Log cleanup activity for monitoring
  if (cleaned > 0) {
    console.log(`[Session] Cleaned ${cleaned} expired sessions, ${sessions.size} remaining`);
  }
}, 5 * 60 * 1000).unref(); // Run every 5 minutes, don't keep process alive
