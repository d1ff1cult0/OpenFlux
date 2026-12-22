import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RateLimiter } from "./ratelimit";

describe("retention of client keys", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("drops every key within ten minutes after its last request, without further traffic", () => {
    const limiter = new RateLimiter({ capacity: 2, perMinute: 6 });
    limiter.take("a");
    vi.advanceTimersByTime(5 * 60_000 + 30_000);
    limiter.take("b");
    expect(limiter.size).toBe(2);
    vi.advanceTimersByTime(4 * 60_000 + 30_000);
    expect(limiter.size).toBe(1);
    vi.advanceTimersByTime(5 * 60_000 + 30_000);
    expect(limiter.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not forget a client that is still limited", () => {
    const limiter = new RateLimiter({ capacity: 1, perMinute: 0.01 });
    expect(limiter.take("a").ok).toBe(true);
    for (let i = 0; i < 20; i++) {
      vi.advanceTimersByTime(60_000);
      expect(limiter.take("a").ok).toBe(false);
    }
  });
});
