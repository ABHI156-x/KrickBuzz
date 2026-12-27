import crypto from "node:crypto";

const LUA_SLIDING_WINDOW = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
if count >= limit then
  return 0
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return 1
`;

export class SlidingWindowRateLimiter {
  constructor({ limit = 5, windowMs = 10_000, getRedis = () => null } = {}) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.getRedis = getRedis;
    this.windows = new Map();
  }

  async consume(key, now = Date.now()) {
    const redis = this.getRedis?.();
    if (redis && redis.isOpen) {
      try {
        const member = `${now}:${crypto.randomUUID()}`;
        const allowed = await redis.eval(LUA_SLIDING_WINDOW, {
          keys: [`krikbuzz:rl:${key}`],
          arguments: [String(now), String(this.windowMs), String(this.limit), member],
        });
        return Number(allowed) === 1;
      } catch {
        // Fall back to atomic local window if Redis errors
      }
    }

    // Synchronous check + push with no await in between so concurrent requests cannot race
    const cutoff = now - this.windowMs;
    const prev = this.windows.get(key) || [];
    const active = prev.filter((ts) => ts > cutoff);
    if (active.length >= this.limit) {
      this.windows.set(key, active);
      return false;
    }
    active.push(now);
    this.windows.set(key, active);
    return true;
  }

  reset() {
    this.windows.clear();
  }
}
