export class MemoryRateLimiter {
  constructor({ maxAttempts = 5, windowMs = 60_000 } = {}) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
    this.entries = new Map();
  }

  consume(key) {
    const now = Date.now();
    const current = this.entries.get(key);

    if (!current || current.resetAt <= now) {
      const resetAt = now + this.windowMs;
      this.entries.set(key, { count: 1, resetAt });
      return { allowed: true, remaining: this.maxAttempts - 1, resetAt };
    }

    if (current.count >= this.maxAttempts) {
      return { allowed: false, remaining: 0, resetAt: current.resetAt };
    }

    current.count += 1;
    return { allowed: true, remaining: this.maxAttempts - current.count, resetAt: current.resetAt };
  }

  reset(key) {
    this.entries.delete(key);
  }
}
