// Centralized configuration with validation and defaults
export const config = {
  // Server
  port: Number(process.env.PORT || 8080),
  publicBaseUrl: process.env.PUBLIC_BASE_URL,
  publicWsUrl: process.env.PUBLIC_WS_URL,
  
  // Twilio
  twilio: {
    accountSid: process.env.TWILIO_ACCOUNT_SID,
    authToken: process.env.TWILIO_AUTH_TOKEN,
    voiceNumber: process.env.TWILIO_VOICE_NUMBER,
    messagingFrom: process.env.TWILIO_MESSAGING_FROM,
  },
  
  // Deepgram
  deepgram: {
    apiKey: process.env.DEEPGRAM_API_KEY,
    model: process.env.DEEPGRAM_MODEL || 'nova-3',
    punctuate: true,
    interimResults: true,
    encoding: 'mulaw',
    sampleRate: 8000,
  },
  
  // Anthropic Claude (LLM)
  // OPTIMIZATION: For FAQ routing & appointment booking, claude-haiku-3-5-20241022
  // would likely suffice at ~10x lower cost. Set ANTHROPIC_MODEL env var to switch.
  // Current: claude-sonnet-4-6 (~$3/$15 per MTok)
  // Alternative: claude-haiku-3-5-20241022 (~$0.80/$4 per MTok)
  anthropic: {
    apiKey: process.env.ANTHROPIC_API_KEY,
    model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6',
    maxTokens: Number(process.env.ANTHROPIC_MAX_TOKENS || 500),
  },

  // TTS (Twilio built-in for now, Cartesia upgrade planned)
  tts: {
    voice: process.env.TTS_VOICE || 'sage',
  },
  
  // Gmail
  gmail: {
    user: process.env.GMAIL_USER,
    clientId: process.env.GMAIL_CLIENT_ID,
    clientSecret: process.env.GMAIL_CLIENT_SECRET,
    refreshToken: process.env.GMAIL_REFRESH_TOKEN,
    appPassword: process.env.GMAIL_APP_PASSWORD,
  },
  
  // Email settings
  email: {
    to: process.env.EMAIL_TO,
    disabled: process.env.DISABLE_EMAIL === 'true',
  },
  
  // Business
  business: {
    name: process.env.BUSINESS_NAME || 'My Bookkeeping Pro',
    bookingUrl: process.env.BOOKING_URL || 'https://mybookkeepingpro.com/contact/',
  },
  
  // Timers (milliseconds)
  timers: {
    summaryGrace: Number(process.env.SUMMARY_GRACE_MS || 20000),
    replyIdle: Number(process.env.REPLY_IDLE_MS || 30000),
    replyIdleEmail: Number(process.env.REPLY_IDLE_EMAIL_MS || 70000),
    replyIdleQuestion: Number(process.env.REPLY_IDLE_QUESTION_MS || 45000),
    confirmDebounce: Number(process.env.CONFIRM_DEBOUNCE_MS || 3000),
  },
  
  // Session management
  session: {
    ttl: Number(process.env.SESSION_TTL_MS || 2 * 60 * 60 * 1000), // 2 hours
    inactiveTtl: Number(process.env.INACTIVE_TTL_MS || 30 * 60 * 1000), // 30 minutes
    maxSessions: Number(process.env.MAX_SESSIONS || 1000),
  },
  
  // Performance
  performance: {
    shutdownTimeout: Number(process.env.SHUTDOWN_TIMEOUT_MS || 10000),
    keepAliveInterval: Number(process.env.KEEPALIVE_INTERVAL_MS || 8000),
    metricsEnabled: process.env.EXPOSE_METRICS === 'true',
  },
  
  // Feature flags
  features: {
    rateLimiting: process.env.ENABLE_RATE_LIMITING !== 'false',
    circuitBreaker: process.env.ENABLE_CIRCUIT_BREAKER !== 'false',
    retryLogic: process.env.ENABLE_RETRY_LOGIC !== 'false',
  },
};

// Validate required configuration
export function validateConfig() {
  const required = [
    ['publicBaseUrl', config.publicBaseUrl],
    ['publicWsUrl', config.publicWsUrl],
    ['twilio.accountSid', config.twilio.accountSid],
    ['twilio.authToken', config.twilio.authToken],
    ['deepgram.apiKey', config.deepgram.apiKey],
    ['anthropic.apiKey', config.anthropic.apiKey],
    ['gmail.user', config.gmail.user],
    ['email.to', config.email.to],
  ];
  
  const missing = required.filter(([name, value]) => !value).map(([name]) => name);
  
  if (missing.length > 0) {
    throw new Error(`Missing required configuration: ${missing.join(', ')}`);
  }

  // Warn about Gmail configuration
  if (!config.gmail.appPassword &&
      !(config.gmail.clientId && config.gmail.clientSecret && config.gmail.refreshToken)) {
    console.warn('[Config] Gmail not fully configured: set GMAIL_APP_PASSWORD or OAuth2 credentials');
  }

  return true;
}