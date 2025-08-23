// Simple metrics collection for monitoring
class Metrics {
  constructor() {
    this.counters = new Map();
    this.timers = new Map();
    this.gauges = new Map();
    this.startTime = Date.now();
  }
  
  incrementCounter(name, value = 1) {
    const current = this.counters.get(name) || 0;
    this.counters.set(name, current + value);
  }
  
  recordTimer(name, duration) {
    if (!this.timers.has(name)) {
      this.timers.set(name, {
        count: 0,
        total: 0,
        min: Infinity,
        max: -Infinity,
        avg: 0
      });
    }
    
    const timer = this.timers.get(name);
    timer.count++;
    timer.total += duration;
    timer.min = Math.min(timer.min, duration);
    timer.max = Math.max(timer.max, duration);
    timer.avg = timer.total / timer.count;
  }
  
  setGauge(name, value) {
    this.gauges.set(name, value);
  }
  
  async timeAsync(name, fn) {
    const start = Date.now();
    try {
      const result = await fn();
      this.recordTimer(name, Date.now() - start);
      return result;
    } catch (error) {
      this.recordTimer(name, Date.now() - start);
      this.incrementCounter(`${name}.errors`);
      throw error;
    }
  }
  
  getSnapshot() {
    const uptime = Date.now() - this.startTime;
    
    return {
      uptime,
      counters: Object.fromEntries(this.counters),
      timers: Object.fromEntries(this.timers),
      gauges: Object.fromEntries(this.gauges),
      memory: process.memoryUsage(),
      timestamp: new Date().toISOString()
    };
  }
  
  reset() {
    this.counters.clear();
    this.timers.clear();
    // Keep gauges as they represent current state
  }
}

export const metrics = new Metrics();

// Auto-collect memory metrics every minute
setInterval(() => {
  const mem = process.memoryUsage();
  metrics.setGauge('memory.rss', mem.rss);
  metrics.setGauge('memory.heapUsed', mem.heapUsed);
  metrics.setGauge('memory.heapTotal', mem.heapTotal);
}, 60000).unref();