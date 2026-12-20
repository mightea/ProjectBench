import { describe, expect, it } from 'vitest';
import { FailureLimiter } from './rate-limit.ts';

describe('FailureLimiter', () => {
  it('blocks a key after too many failures until the window ends', () => {
    const limiter = new FailureLimiter(2, 1000);
    limiter.fail('a', 0);
    expect(limiter.retryAfter('a', 10)).toBe(0);
    limiter.fail('a', 10);
    expect(limiter.retryAfter('a', 10)).toBe(990);
    expect(limiter.retryAfter('a', 1000)).toBe(0);
  });

  it('keeps the number of tracked keys bounded', () => {
    const limiter = new FailureLimiter(5, 1000, 100);
    for (let i = 0; i < 1000; i++) limiter.fail(`key-${i}`, 0);
    expect(limiter.size).toBeLessThanOrEqual(100);
    // Expired entries go first once the map is full.
    limiter.fail('late', 5000);
    expect(limiter.size).toBe(1);
  });
});
