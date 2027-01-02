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
 * backoff (honouring Retry-After), and enforces a timeout. A dataset that keeps
 * failing is left alone for DOWN_MS: requests for it fail at once meanwhile, and
 * so do a visitor's requests for others of that host that have not answered lately.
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
    );
    CREATE TABLE IF NOT EXISTS outages (dataset TEXT PRIMARY KEY, outage TEXT NOT NULL);`);
  // What was down before a restart is probably down after it: no visitor has to find that out again.
  for (const r of db.prepare("SELECT dataset, outage FROM outages").all() as { dataset: string; outage: string }[]) {
    if (!health.outages.has(r.dataset)) health.outages.set(r.dataset, JSON.parse(r.outage) as Outage);
  }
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
    /** How long the source asked to be left alone (Retry-After), 0 when it did not say. */
    public retryAfterMs = 0,
  ) {
    super(message);
  }
}

/** No request was sent, because the source failed a moment ago. */
class NotAsked extends UpstreamError {}

/** How long a dataset that failed every attempt is left alone. */
const DOWN_MS = 5 * 60_000;
/** The longest time a source can ask for with Retry-After. */
const MOST_DOWN_MS = 60 * 60_000;
/** After this many failures in a row, of any of its datasets, a host is left alone as a whole: it has other things to do. */
const ENOUGH_FAILURES = 4;
/** After this time without another try, a failure says nothing any more. */
const FORGET_MS = 6 * 60 * 60_000;
/** For this long after an answer, a dataset counts as working although others of its host fail: two rounds of the ingestion. */
const ANSWERS_MS = 30 * 60_000;
/** How long the scheduled ingestion waits for a dataset while others of the same host fail. Energy-Charts took 16 s for an answer in January 2027. */
const PROBE_MS = 25_000;
/** How long a visitor waits for something that is not stored. Sources answer in a few seconds, or not at all. */
const VISITOR_MS = 8_000;

export interface HostOutage {
  host: string;
  /** First failure since the last answer. */
  since: number;
  /** No request is sent before this time. */
  until: number;
  error: string;
}
interface Outage extends HostOutage {
  /** The host asked for fewer requests (HTTP 429) or failed several times in a row, which holds for everything it has. */
  refused: boolean;
}

/**
 * Failures by dataset, as a host can answer for one and not for another: Energy-Charts had Germany in half a second
 * in January 2027, and ran out of time for Belgium.
 */
interface Health {
  outages: Map<string, Outage>;
  /** When a dataset last answered. */
  answered: Map<string, number>;
  /** When a request for a dataset was last sent, whatever came of it. */
  asked: Map<string, number>;
  /** Failures of a host since its last answer, or since it was last left alone. */
  failed: Map<string, number>;
}
// Shared through globalThis: instrumentation and route handlers may be bundled as separate module instances.
const health: Health = ((globalThis as unknown as { __openfluxOutages?: Health }).__openfluxOutages ??= { outages: new Map(), answered: new Map(), asked: new Map(), failed: new Map() });
/** When a request for a dataset (a key without its month or week) was last sent; before the start of the server only its last failure is known, and 0 stands for never. */
export function lastAsked(dataset: string): number {
  database(); // has the failures from before a restart
  const failed = health.outages.get(dataset);
  return health.asked.get(dataset) ?? (failed ? failed.until - DOWN_MS : 0);
}

/** What fails or answers together: a key without its month or week. */
const datasetOf = (key: string) => key.replace(/:(month|week)=.*$/, "");

/** Hosts for which a visitor has waited in vain since their last answer. It takes a minute to be sure that a host is down; meanwhile nobody else has to wait. */
const slow = new Set<string>();

/** Hosts with a dataset that has not answered since its last failure, each with its oldest failure. */
export function hostOutages(): HostOutage[] {
  const hosts = new Map<string, HostOutage>();
  for (const [dataset, o] of health.outages) {
    if (o.until < Date.now() - FORGET_MS) setOutage(dataset, null);
    else if (!hosts.has(o.host) || o.since < hosts.get(o.host)!.since) hosts.set(o.host, { host: o.host, since: o.since, until: o.until, error: o.error });
  }
  return [...hosts.values()];
}
/** Remembers that a dataset failed, or with null that it answers again. */
function setOutage(dataset: string, outage: Outage | null): void {
  if (outage) {
    health.outages.set(dataset, outage);
    database().prepare("INSERT OR REPLACE INTO outages (dataset, outage) VALUES (?, ?)").run(dataset, JSON.stringify(outage));
  } else if (health.outages.delete(dataset)) {
    database().prepare("DELETE FROM outages WHERE dataset = ?").run(dataset);
  }
}
const troubled = (host: string) => hostOutages().some((o) => o.host === host);

/** Whether a failure says something about the source, and not about this one request. */
const hostFailure = (status: number) => status === 429 || status >= 500;

async function fetchFrom(key: string, url: string, timeoutMs: number, patient: boolean): Promise<string> {
  const host = new URL(url).host;
  const dataset = datasetOf(key);
  // A visitor does not find out which datasets of a failing host still work; the ingestion does, for everybody.
  const check = () => {
    const now = Date.now();
    const answers = now - (health.answered.get(dataset) ?? -Infinity) < ANSWERS_MS;
    const stop = [...health.outages].find(([name, o]) => o.host === host && now < o.until && (o.refused || name === dataset || (!patient && !answers)));
    if (stop) throw new NotAsked(stop[1].error, 503);
  };
  check();
  const send = () => {
    check(); // others may have failed while this one was in the queue, or between two attempts
    health.asked.set(dataset, Date.now());
  };
  const probe = patient && troubled(host);
  try {
    const body = await fetchWithRetry(url, send, Math.min(timeoutMs, probe ? PROBE_MS : patient ? Infinity : VISITOR_MS), patient, probe);
    setOutage(dataset, null);
    health.answered.set(dataset, Date.now());
    health.failed.delete(host);
    slow.delete(host);
    return body;
  } catch (e) {
    const err = e as UpstreamError;
    if (hostFailure(err.status) && !(err instanceof NotAsked)) {
      const at = Date.now();
      health.answered.delete(dataset);
      const failed = (health.failed.get(host) ?? 0) + 1;
      const refused = err.status === 429 || failed >= ENOUGH_FAILURES;
      health.failed.set(host, refused ? 0 : failed);
      setOutage(dataset, { host, since: health.outages.get(dataset)?.since ?? at, until: at + Math.min(MOST_DOWN_MS, Math.max(DOWN_MS, err.retryAfterMs)), error: err.message, refused });
    }
    throw e;
  }
}

/**
 * A `patient` caller is the scheduled ingestion. A visitor gets one retry when the source fails, and none when it says nothing
 * or asks for fewer requests: a page that needs ten datasets would send it twenty. A probe gets none.
 */
async function fetchWithRetry(url: string, beforeEach: () => void, timeoutMs: number, patient: boolean, probe: boolean): Promise<string> {
  const host = new URL(url).host;
  const retries = (most: number) => (probe ? 0 : patient ? most : 1);
  let delay = 2000;
  for (let attempt = 0; ; attempt++) {
    await acquire(host);
    try {
      beforeEach();
    } catch (e) {
      release(host);
      throw e;
    }
    let res: Response;
    try {
      res = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": "OpenFlux/0.1 (open-source energy platform)" },
      });
    } catch (e) {
      release(host);
      if (attempt >= (patient ? retries(3) : 0)) throw new UpstreamError(`request to ${host} failed: ${(e as Error).message}`, 504);
      await sleep(delay);
      delay *= 2;
      continue;
    }
    release(host);
    if (res.ok) return await res.text();
    const seconds = Number(res.headers.get("retry-after"));
    const retryAfterMs = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0;
    // Whoever asks for a longer pause than DOWN_MS gets it from everybody, see fetchFrom.
    if (hostFailure(res.status) && attempt < retries(5) && (patient || res.status !== 429) && retryAfterMs <= DOWN_MS) {
      await sleep(retryAfterMs || delay);
      delay *= 2;
      continue;
    }
    const text = (await res.text()).slice(0, 300);
    throw new UpstreamError(`${host} responded ${res.status}: ${text}`, res.status, retryAfterMs);
  }
}

/** How long after its expiry an entry is answered without waiting for a new one. */
const STALE_MS = 6 * 3_600_000;
/** How long a visitor waits for the renewal of an older entry. */
const RENEW_WAIT_MS = 2_500;
/** How long a visitor waits for something not stored from a host in trouble. One that is back answers well within this, and a later answer is stored for the next visitor. */
const TROUBLED_WAIT_MS = 1_000;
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
    renewal = fetchFrom(key, url, timeoutMs, patient)
      .then((body) => {
        database()
          .prepare("INSERT OR REPLACE INTO responses (key, fetched_at, expires_at, body) VALUES (?, ?, ?, ?)")
          .run(key, now, ttlMs === null ? null : now + ttlMs, body);
        return { body, fetchedAt: now, fromCache: false };
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, renewal);
  }
  if (patient) return renewal;
  if (!row) {
    // The ingestion can be waiting for the same host, and a visitor does not wait for both. The answer is stored when it comes.
    let timer: NodeJS.Timeout;
    const { host } = new URL(url);
    // A host where something failed at the last try, or that kept somebody waiting just now, gets less time. That holds for all it has,
    // because few requests go at the same time: what would answer waits in the queue behind what does not.
    const most = troubled(host) || slow.has(host) ? TROUBLED_WAIT_MS : Math.min(timeoutMs, VISITOR_MS) + 1_000;
    const enough = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        slow.add(host);
        reject(new UpstreamError(`${host} did not answer in time`, 504));
      }, most);
    });
    return Promise.race([renewal, enough]).finally(() => clearTimeout(timer));
  }
  // Something is stored: the caller's provenance shows when it was retrieved.
  const stored: CachedText = { body: row.body, fetchedAt: row.fetched_at, fromCache: true };
  const renewed = renewal.catch(() => stored);
  const { host } = new URL(url);
  // Nobody waits to find out whether a host that was down is back.
  if (row.expires_at! > now - STALE_MS || troubled(host) || slow.has(host)) return stored;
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
