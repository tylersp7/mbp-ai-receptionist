// Exponential backoff retry handler
export async function withRetry(fn, options = {}) {
  const {
    maxAttempts = 3,
    initialDelay = 1000,
    maxDelay = 10000,
    factor = 2,
    shouldRetry = (error) => true,
    onRetry = null
  } = options;

  let lastError;
  
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      
      if (attempt === maxAttempts || !shouldRetry(error)) {
        throw error;
      }
      
      const delay = Math.min(initialDelay * Math.pow(factor, attempt - 1), maxDelay);
      
      if (onRetry) {
        onRetry(error, attempt, delay);
      }
      
      console.log(`[Retry] Attempt ${attempt}/${maxAttempts} failed, retrying in ${delay}ms`);
      
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  
  throw lastError;
}

// Specific retry configurations for different services
export const retryConfigs = {
  twilio: {
    maxAttempts: 3,
    initialDelay: 500,
    shouldRetry: (error) => {
      // Don't retry on authentication errors or invalid numbers
      if (error.code === 20003 || error.code === 21211) return false;
      // Retry on rate limiting and temporary failures
      return error.code === 20429 || error.code >= 500;
    }
  },
  anthropic: {
    maxAttempts: 3,
    initialDelay: 1000,
    shouldRetry: (error) => {
      // Retry on rate limiting and server errors
      return error.status === 429 || error.status >= 500;
    }
  },
  email: {
    maxAttempts: 2,
    initialDelay: 2000,
    shouldRetry: (error) => {
      // Retry on temporary failures
      return error.code === 'ECONNREFUSED' || error.code === 'ETIMEDOUT';
    }
  }
};