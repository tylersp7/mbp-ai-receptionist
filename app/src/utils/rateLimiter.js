// Rate limiter utility for preventing abuse
export class RateLimiter {
  constructor(maxRequests = 10, windowMs = 60000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.requests = new Map();
    
    // PERFORMANCE FIX: Scheduled cleanup instead of probabilistic (was 1% random chance)
    // Prevents memory leak by ensuring cleanup happens regularly
    // Run cleanup every 5 minutes to remove expired entries
    this.cleanupInterval = setInterval(() => {
      this.cleanup();
    }, 5 * 60 * 1000); // 5 minutes
  }

  isAllowed(identifier) {
    const now = Date.now();
    const windowStart = now - this.windowMs;
    
    if (!this.requests.has(identifier)) {
      this.requests.set(identifier, []);
    }
    
    const timestamps = this.requests.get(identifier);
    const validTimestamps = timestamps.filter(t => t > windowStart);
    
    if (validTimestamps.length >= this.maxRequests) {
      return false;
    }
    
    validTimestamps.push(now);
    this.requests.set(identifier, validTimestamps);
    
    // REMOVED: Probabilistic cleanup that could miss cleaning for extended periods
    // Now handled by scheduled interval in constructor
    
    return true;
  }
  
  cleanup() {
    const now = Date.now();
    const windowStart = now - this.windowMs;
    
    // Log cleanup for monitoring
    const sizeBefore = this.requests.size;
    
    for (const [key, timestamps] of this.requests.entries()) {
      const validTimestamps = timestamps.filter(t => t > windowStart);
      if (validTimestamps.length === 0) {
        this.requests.delete(key);
      } else {
        this.requests.set(key, validTimestamps);
      }
    }
    
    // Only log if entries were removed
    if (sizeBefore > this.requests.size) {
      console.log(`[RateLimiter] Cleanup: removed ${sizeBefore - this.requests.size} expired entries`);
    }
  }
  
  // PERFORMANCE FIX: Added destroy method for proper cleanup
  // Call this when shutting down to prevent interval leak
  destroy() {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
    this.requests.clear();
  }
}