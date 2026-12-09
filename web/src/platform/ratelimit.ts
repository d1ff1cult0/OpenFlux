/**
 * Token-bucket rate limiting for the public API, in memory.
 *
 * Privacy: a client is identified by a salted SHA-256 hash of its IP address.
 * The salt is random per server process and never stored, so the keys cannot
 * be linked to an address afterwards; buckets of idle clients are dropped
 * after ten minutes. Nothing is logged.
 */

import { createHash, randomBytes } from "node:crypto";

export interface Bucket {
  /** Maximum burst. */
  capacity: number;
  /** Tokens added per minute. */
  perMinute: number;
}

export interface Decision {
  ok: boolean;
  limit: number;
  remaining: number;
  /** Seconds until one token is available (0 when ok). */
  retryAfter: number;
}

const SALT = randomBytes(16);
const IDLE_MS = 10 * 60_000;
const MAX_KEYS = 50_000;

/** The client's address as seen through the deployment's reverse proxy, hashed. */
export function clientKey(req: Request): string {
  const h = req.headers;
  const xff = h.get("x-forwarded-for");
  // Cloudflare and most proxies overwrite these; the last X-Forwarded-For
  // entry is the one the nearest proxy appended.
  const ip = h.get("cf-connecting-ip") ?? h.get("x-real-ip") ?? (xff ? xff.split(",").at(-1)!.trim() : "direct");
  return createHash("sha256").update(SALT).update(ip).digest("base64url").slice(0, 22);
}

export class RateLimiter {
  private buckets = new Map<string, { tokens: number; at: number }>();

  constructor(private readonly bucket: Bucket) {}

  take(key: string, now = Date.now()): Decision {
    const { capacity, perMinute } = this.bucket;
    const perMs = perMinute / 60_000;
    const b = this.buckets.get(key) ?? { tokens: capacity, at: now };
    b.tokens = Math.min(capacity, b.tokens + (now - b.at) * perMs);
    b.at = now;
    this.buckets.set(key, b);
    if (this.buckets.size > MAX_KEYS) this.sweep(now);
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return { ok: true, limit: capacity, remaining: Math.floor(b.tokens), retryAfter: 0 };
    }
    return { ok: false, limit: capacity, remaining: 0, retryAfter: Math.ceil((1 - b.tokens) / perMs / 1000) };
  }

  private sweep(now: number) {
    for (const [k, b] of this.buckets) if (now - b.at > IDLE_MS) this.buckets.delete(k);
  }

  get size(): number {
    return this.buckets.size;
  }
}
