import * as Sentry from "@sentry/node";
import { nodeProfilingIntegration } from "@sentry/profiling-node";

// Initialize Sentry (only if DSN is provided)
if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || 'development',
    
    integrations: [
      nodeProfilingIntegration(),
    ],
    
    // Performance Monitoring
    tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
    
    // Profiling
    profilesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
    
    // Filter out health check and webhook verification requests
    beforeSend(event, hint) {
      const error = hint.originalException;
      const url = event.request?.url;
      
      // Don't log health check errors
      if (url && url.includes('/health')) {
        return null;
      }
      
      return event;
    },
  });

  console.log('Sentry initialized for error monitoring');
} else {
  console.log('Sentry DSN not found - error monitoring disabled');
}

export default Sentry;