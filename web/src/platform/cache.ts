/**
 * Persistent response cache and polite HTTP client for data connectors.
 *
 * Raw upstream responses are stored in SQLite (Node's built-in `node:sqlite`)
 * keyed by a request key that never contains secrets. Each entry records when
 * it was fetched, so provenance can state the retrieval time. Historical
 * chunks (fully in the past) are kept indefinitely: this is the platform's
 * historical store. Recent chunks expire after a short TTL. An entry that
 * expired less than STALE_MS ago is still answered at once and renewed in the
 * background, so that a visitor does not wait for a rate-limited source.
 *
 * The client limits concurrency per host, retries on 429/5xx with exponential
 * backoff (honouring Retry-After), and enforces a timeout.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { envString } from "./env";

/** Directory of the response cache (OPENFLUX_CACHE_DIR). */
export function cacheDir(): string {
  return envString("OPENFLUX_CACHE_DIR", path.join(process.cwd(), "data", "cache"));
}

const CACHE_DIR = cacheDir();

let db: DatabaseSync | null = null;

function database(): DatabaseSync {
  if (db) return db;
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  db = new DatabaseSync(path.join(CACHE_DIR, "responses.sqlite"));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS responses (
      key TEXT PRIMARY KEY,
      fetched_at INTEGER NOT NULL,
      expires_at INTEGER,          -- NULL = never (historical data)
      body TEXT NOT NULL
    );`);
  // Weather used to be cached under a key per hour (or day), which left a row behind every
  // hour; it now has one key per location. Remove the old rows, which nothing reads.
  db.exec(`DELETE FROM responses WHERE key GLOB 'open-meteo:*:[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'`);
  return db;
}

interface CacheRow {
  fetched_at: number;
  expires_at: number | null;
  body: string;
}

export interface CachedText {
  body: string;
  fetchedAt: number;
  fromCache: boolean;
}

const inflight = new Map<string, Promise<CachedText>>();
const hostSlots = new Map<string, number>();
const hostQueue = new Map<string, (() => void)[]>();
const hostLastStart = new Map<string, number>();

/**
 * Per-host politeness policy. Energy-Charts rate-limits bursts (HTTP 429
 * observed with 3 parallel requests), so it is queried sequentially with a
 * minimum spacing. Unknown hosts get a modest default.
 */
const HOST_POLICY: Record<string, { concurrency: number; minIntervalMs: number }> = {
  "api.energy-charts.info": { concurrency: 1, minIntervalMs: 800 },
  "web-api.tp.entsoe.eu": { concurrency: 2, minIntervalMs: 250 },
  "api.open-meteo.com": { concurrency: 2, minIntervalMs: 100 },
};
const DEFAULT_POLICY = { concurrency: 2, minIntervalMs: 100 };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function acquire(host: string): Promise<void> {
  const policy = HOST_POLICY[host] ?? DEFAULT_POLICY;
  const used = hostSlots.get(host) ?? 0;
  if (used < policy.concurrency) {
    hostSlots.set(host, used + 1);
  } else {
    await new Promise<void>((resolve) => {
      const q = hostQueue.get(host) ?? [];
      q.push(resolve);
      hostQueue.set(host, q);
    });
  }
  const wait = (hostLastStart.get(host) ?? 0) + policy.minIntervalMs - Date.now();
  if (wait > 0) await sleep(wait);
  hostLastStart.set(host, Date.now());
}

function release(host: string): void {
  const q = hostQueue.get(host);
  const next = q?.shift();
  if (next) next();
  else hostSlots.set(host, Math.max(0, (hostSlots.get(host) ?? 1) - 1));
}

export class UpstreamError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

async function fetchWithRetry(url: string, timeoutMs: number): Promise<string> {
  const host = new URL(url).host;
  let delay = 2000;
  for (let attempt = 0; ; attempt++) {
    await acquire(host);
    let res: Response;
    try {
      res = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": "OpenFlux/0.1 (open-source energy platform)" },
      });
    } catch (e) {
      release(host);
      if (attempt >= 3) throw new UpstreamError(`request to ${host} failed: ${(e as Error).message}`, 504);
      await sleep(delay);
      delay *= 2;
      continue;
    }
    release(host);
    if (res.ok) return await res.text();
    if ((res.status === 429 || res.status >= 500) && attempt < 5) {
      const retryAfter = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : delay);
      delay *= 2;
      continue;
    }
    const text = (await res.text()).slice(0, 300);
    throw new UpstreamError(`${host} responded ${res.status}: ${text}`, res.status);
  }
}

/** How long after its expiry an entry is still shown while a new one is fetched. */
const STALE_MS = 6 * 3_600_000;
/** Set while the scheduled ingestion runs: it is there to renew entries, so it waits for them. */
const waiting = new AsyncLocalStorage<true>();

/** Runs `job` so that every expired entry it needs is renewed before it continues. */
export function waitForFresh<T>(job: () => Promise<T>): Promise<T> {
  return waiting.run(true, job);
}

/**
 * Returns the response body for `url`, from cache if fresh or recently expired.
 * @param key stable cache key without secrets
 * @param url request URL (may contain secrets; never stored or logged)
 * @param ttlMs time to live, or null for immutable historical data
 */
export async function cachedFetch(
  key: string,
  url: string,
  ttlMs: number | null,
  timeoutMs = 30_000,
): Promise<CachedText> {
  const now = Date.now();
  const row = database().prepare("SELECT fetched_at, expires_at, body FROM responses WHERE key = ?").get(key) as
    | CacheRow
    | undefined;
  if (row && (row.expires_at === null || row.expires_at > now)) {
    return { body: row.body, fetchedAt: row.fetched_at, fromCache: true };
  }
  const stale = row && !waiting.getStore() && row.expires_at! > now - STALE_MS ? { body: row.body, fetchedAt: row.fetched_at, fromCache: true } : null;
  const pending = inflight.get(key);
  if (pending) return stale ?? pending;
  const p = (async () => {
    try {
      const body = await fetchWithRetry(url, timeoutMs);
      database()
        .prepare("INSERT OR REPLACE INTO responses (key, fetched_at, expires_at, body) VALUES (?, ?, ?, ?)")
        .run(key, now, ttlMs === null ? null : now + ttlMs, body);
      return { body, fetchedAt: now, fromCache: false };
    } catch (e) {
      // Serve stale data rather than nothing, but only if we have it; the
      // caller's provenance shows the retrieval time.
      if (row) return { body: row.body, fetchedAt: row.fetched_at, fromCache: true };
      throw e;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, p);
  // With a stored row `p` never rejects, so nobody has to wait for it.
  return stale ?? p;
}

export function cacheStats(): { entries: number; bytes: number; permanent: number } {
  const r = database()
    .prepare("SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(body)), 0) AS b, COALESCE(SUM(expires_at IS NULL), 0) AS p FROM responses")
    .get() as { n: number; b: number; p: number };
  return { entries: r.n, bytes: r.b, permanent: r.p };
}
