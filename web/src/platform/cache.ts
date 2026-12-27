/**
 * Persistent response cache and polite HTTP client for data connectors.
 *
 * Raw upstream responses are stored in SQLite (Node's built-in `node:sqlite`)
 * keyed by a request key that never contains secrets. Each entry records when
 * it was fetched, so provenance can state the retrieval time. Historical
 * chunks (fully in the past) are kept indefinitely: this is the platform's
 * historical store. Recent chunks expire after a short TTL. A visitor never
 * waits long for something that is stored: an entry that expired less than
 * STALE_MS ago is answered at once and renewed in the background, an older one
 * gets RENEW_WAIT_MS to be renewed (nothing if its host was down at the last try)
 * and is then answered as it is, with the time at which it was retrieved.
 *
 * The client limits concurrency per host, retries on 429/5xx with exponential
 * backoff (honouring Retry-After), and enforces a timeout. A host that keeps
 * failing is left alone for DOWN_MS: requests to it fail at once meanwhile.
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
  "www.smard.de": { concurrency: 1, minIntervalMs: 300 },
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

/** How long a host that failed every attempt is left alone. */
const DOWN_MS = 5 * 60_000;

export interface HostOutage {
  host: string;
  /** First failure since the last answer. */
  since: number;
  /** No request is sent before this time. */
  until: number;
  error: string;
}
// Shared through globalThis: instrumentation and route handlers may be bundled as separate module instances.
const outages: Map<string, HostOutage> = ((globalThis as unknown as { __openfluxOutages?: Map<string, HostOutage> }).__openfluxOutages ??= new Map());

/** Hosts for which a visitor has waited in vain since their last answer. It takes a minute to be sure that a host is down; meanwhile nobody else has to wait. */
const slow = new Set<string>();

/** Hosts that have not answered since their last failure. */
export function hostOutages(): HostOutage[] {
  return [...outages.values()];
}

/** Whether a failure says something about the host, and not about this one request. */
const hostFailure = (status: number) => status === 429 || status >= 500;

async function fetchFrom(url: string, timeoutMs: number, patient: boolean): Promise<string> {
  const host = new URL(url).host;
  const down = outages.get(host);
  if (down && Date.now() < down.until) throw new UpstreamError(down.error, 503);
  try {
    const body = await fetchWithRetry(url, timeoutMs, patient);
    outages.delete(host);
    slow.delete(host);
    return body;
  } catch (e) {
    const err = e as UpstreamError;
    if (hostFailure(err.status)) {
      const now = Date.now();
      outages.set(host, { host, since: outages.get(host)?.since ?? now, until: now + DOWN_MS, error: err.message });
    }
    throw e;
  }
}

/** A `patient` caller is the scheduled ingestion; a visitor gets one retry. */
async function fetchWithRetry(url: string, timeoutMs: number, patient: boolean): Promise<string> {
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
      if (attempt >= (patient ? 3 : 1)) throw new UpstreamError(`request to ${host} failed: ${(e as Error).message}`, 504);
      await sleep(delay);
      delay *= 2;
      continue;
    }
    release(host);
    if (res.ok) return await res.text();
    if (hostFailure(res.status) && attempt < (patient ? 5 : 1)) {
      const retryAfter = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : delay);
      delay *= 2;
      continue;
    }
    const text = (await res.text()).slice(0, 300);
    throw new UpstreamError(`${host} responded ${res.status}: ${text}`, res.status);
  }
}

/** How long after its expiry an entry is answered without waiting for a new one. */
const STALE_MS = 6 * 3_600_000;
/** How long a visitor waits for the renewal of an older entry. */
const RENEW_WAIT_MS = 2_500;
/** Set while the scheduled ingestion runs: it is there to renew entries, so it waits for them. */
const waiting = new AsyncLocalStorage<true>();

/** Runs `job` so that every expired entry it needs is renewed before it continues; it fails if one cannot be. */
export function waitForFresh<T>(job: () => Promise<T>): Promise<T> {
  return waiting.run(true, job);
}

/** Set while something runs that is worth showing only if it needs no request. */
const storedOnly = new AsyncLocalStorage<true>();

/** Runs `job` on what is stored, however old; it fails if something is not. So a page that needs years of data costs its source nothing. */
export function fromStore<T>(job: () => Promise<T>): Promise<T> {
  return storedOnly.run(true, job);
}

/** OPENFLUX_OFFLINE=1: no request to any data source, for tests and for a server without internet. */
const offline = () => envString("OPENFLUX_OFFLINE", "") === "1";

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
  if (storedOnly.getStore() || offline()) {
    if (row) return { body: row.body, fetchedAt: row.fetched_at, fromCache: true };
    throw new UpstreamError(`${key} is not stored`, 503);
  }
  const patient = waiting.getStore() === true;
  let renewal = inflight.get(key);
  if (!renewal) {
    renewal = fetchFrom(url, timeoutMs, patient)
      .then((body) => {
        database()
          .prepare("INSERT OR REPLACE INTO responses (key, fetched_at, expires_at, body) VALUES (?, ?, ?, ?)")
          .run(key, now, ttlMs === null ? null : now + ttlMs, body);
        return { body, fetchedAt: now, fromCache: false };
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, renewal);
  }
  if (!row || patient) return renewal;
  // Something is stored: the caller's provenance shows when it was retrieved.
  const stored: CachedText = { body: row.body, fetchedAt: row.fetched_at, fromCache: true };
  const renewed = renewal.catch(() => stored);
  const { host } = new URL(url);
  // Nobody waits to find out whether a host that was down is back.
  if (row.expires_at! > now - STALE_MS || outages.has(host) || slow.has(host)) return stored;
  let done = false;
  void renewed.then(() => (done = true));
  return Promise.race([
    renewed,
    sleep(RENEW_WAIT_MS).then(() => {
      if (!done) slow.add(host);
      return stored;
    }),
  ]);
}

export function cacheStats(): { entries: number; bytes: number; permanent: number } {
  const r = database()
    .prepare("SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(body)), 0) AS b, COALESCE(SUM(expires_at IS NULL), 0) AS p FROM responses")
    .get() as { n: number; b: number; p: number };
  return { entries: r.n, bytes: r.b, permanent: r.p };
}
