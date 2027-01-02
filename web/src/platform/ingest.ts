import { batteryRanking } from "./batteryRanking";
import { hostOutages, lastAsked, waitForFresh } from "./cache";
import { envNumber } from "./env";
import { MIX_COUNTRIES, OPEN_PRICE_ZONES } from "./catalog";
import { dayOf } from "./dayPrices";
import { crossBorderFlows, datasetName, dayAheadPrice, publicPower } from "./sources/energyCharts";
import { DAY, HOUR, MINUTE, calendarMonths, monthLabel, startOfDayUtc, type Range } from "./time";
import type { Frame } from "./types";

/**
 * Scheduled ingestion, in two parts. Only openly licensed sources are
 * ingested; licence enforcement still happens per request.
 *
 * 1. Refresh (every 15 minutes): the datasets shown by default (latest prices
 *    for every open zone, last week of mix and flows per country), so visitors
 *    never wait for rate-limited upstream APIs. While a source fails, a round
 *    comes sooner, and starts with what was asked longest ago: a source that
 *    refuses requests after the first few then gets round to everything.
 * 2. Archive backfill (at start-up, then daily): every whole month of the last
 *    OPENFLUX_BACKFILL_MONTHS months (default 24, 0 disables) for prices, mix
 *    and flows. Closed months are stored permanently (see time.ts archiveTtl);
 *    months that ended less than 60 days ago expire daily, so the daily run
 *    also picks up revisions of provisional data. Months already in the
 *    archive are skipped without any network request.
 */
/** Refresh interval (OPENFLUX_INGEST_INTERVAL_MS): 15 minutes by default, never below one minute. */
export const refreshIntervalMs = () => envNumber("OPENFLUX_INGEST_INTERVAL_MS", 15 * 60_000, 60_000);
/** Months of history to archive (OPENFLUX_BACKFILL_MONTHS): 24 by default, 0 disables. */
export const archiveMonths = () => envNumber("OPENFLUX_BACKFILL_MONTHS", 24, 0, 120);

const INTERVAL_MS = refreshIntervalMs();
const BACKFILL_MONTHS = archiveMonths();
const BACKFILL_EVERY_MS = DAY;
/** When some months could not be had; those that are there cost no request. */
const BACKFILL_AGAIN_MS = 2 * HOUR;
/** How soon to look again whether the archive can have its turn. */
const BACKFILL_LATER_MS = 10 * MINUTE;
/** Whether the archive waits: a source in trouble gives few answers, and those are for the prices of today. After a day it goes on all the same. */
export const archiveWaits = (waitingSince: number, now = Date.now()) => hostOutages().length > 0 && now - waitingSince < DAY;
/** Between rounds while a source fails. Longer than it is left alone after a failure (5 minutes). */
const TROUBLED_INTERVAL_MS = 6 * MINUTE;
/** Extra pause after each month actually downloaded during backfill (politeness). */
const BACKFILL_PAUSE_MS = 1_500;

type Job = [string, () => Promise<Frame>];

export interface BackfillStatus {
  months: number;
  running: boolean;
  total: number;
  done: number;
  downloaded: number;
  failed: { dataset: string; error: string }[];
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
}
export interface IngestStatus {
  lastRunStartedAt: string | null;
  lastRunFinishedAt: string | null;
  ok: number;
  failed: { dataset: string; error: string }[];
  backfill: BackfillStatus;
}
// Shared through globalThis: instrumentation and route handlers may be bundled as separate module instances.
const g = globalThis as unknown as { __openfluxIngest?: IngestStatus; __openfluxIngestStarted?: boolean };
export const ingestStatus: IngestStatus = (g.__openfluxIngest ??= {
  lastRunStartedAt: null,
  lastRunFinishedAt: null,
  ok: 0,
  failed: [],
  backfill: { months: BACKFILL_MONTHS, running: false, total: 0, done: 0, downloaded: 0, failed: [], lastStartedAt: null, lastFinishedAt: null },
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function datasetJobs(range: Range, label: string): Job[] {
  return [
    ...OPEN_PRICE_ZONES.map((z) => [`price ${z.code} ${label}`, () => dayAheadPrice(z.code, range)] as Job),
    ...MIX_COUNTRIES.flatMap((c) => [
      [`mix ${c.code} ${label}`, () => publicPower(c.code, range)] as Job,
      [`flows ${c.code} ${label}`, () => crossBorderFlows(c.code, range)] as Job,
    ]),
  ];
}

/** What a round renews, that which was asked longest ago first. */
export function refreshJobs(asked: (dataset: string) => number = lastAsked): Job[] {
  const today = startOfDayUtc(Date.now());
  const jobs: [dataset: string, Job][] = [
    ...OPEN_PRICE_ZONES.map(
      (z) => [datasetName("price", { bzn: z.code }), [`price ${z.code}`, () => dayAheadPrice(z.code, { start: today - 2 * DAY, end: today + 2 * DAY })]] as [string, Job],
    ),
    ...MIX_COUNTRIES.flatMap((c) => {
      const week = { start: today - 6 * DAY, end: today + DAY };
      return [
        [datasetName("public_power", { country: c.code }), [`mix ${c.code}`, () => publicPower(c.code, week)]],
        [datasetName("cbpf", { country: c.code }), [`flows ${c.code}`, () => crossBorderFlows(c.code, week)]],
      ] as [string, Job][];
    }),
  ];
  return jobs.map(([dataset, job]) => ({ job, at: asked(dataset) })).sort((a, b) => a.at - b.at).map(({ job }) => job);
}

async function refresh(): Promise<void> {
  const jobs = refreshJobs();
  ingestStatus.lastRunStartedAt = new Date().toISOString();
  ingestStatus.ok = 0;
  ingestStatus.failed = [];
  // Sequential on purpose: politeness towards upstream is enforced per host in the cache layer as well.
  for (const [name, job] of jobs) {
    try {
      await waitForFresh(job);
      ingestStatus.ok++;
    } catch (e) {
      ingestStatus.failed.push({ dataset: name, error: (e as Error).message });
    }
  }
  ingestStatus.lastRunFinishedAt = new Date().toISOString();
  console.log(`[ingest] ${ingestStatus.ok}/${jobs.length} datasets refreshed${ingestStatus.failed.length ? `, ${ingestStatus.failed.length} failed` : ""}`);
}

/** Whole months of the backfill window, newest first, excluding the current month. */
export function backfillMonths(months: number, now = Date.now()): Range[] {
  const d = new Date(now);
  const currentMonthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - months, 1);
  return calendarMonths({ start, end: currentMonthStart }).reverse();
}

async function backfill(): Promise<void> {
  const b = ingestStatus.backfill;
  if (BACKFILL_MONTHS === 0 || b.running) return;
  const jobs = backfillMonths(BACKFILL_MONTHS).flatMap((m) => datasetJobs(m, monthLabel(m.start)));
  Object.assign(b, { running: true, total: jobs.length, done: 0, downloaded: 0, failed: [], lastStartedAt: new Date().toISOString() });
  for (const [name, job] of jobs) {
    const t0 = Date.now();
    try {
      const frame = await waitForFresh(job);
      // A fresh download has a retrieval time after the job started; archived months return instantly.
      const downloaded = frame.provenance.some((p) => Date.parse(p.retrievedAt) >= t0 - 1_000);
      if (downloaded) {
        b.downloaded++;
        await sleep(BACKFILL_PAUSE_MS);
      }
    } catch (e) {
      b.failed.push({ dataset: name, error: (e as Error).message });
    }
    b.done++;
  }
  b.running = false;
  b.lastFinishedAt = new Date().toISOString();
  console.log(`[archive] ${b.done - b.failed.length}/${b.total} months present, ${b.downloaded} downloaded${b.failed.length ? `, ${b.failed.length} failed` : ""}`);
}

export function startIngestion(): void {
  if (g.__openfluxIngestStarted) return;
  g.__openfluxIngestStarted = true;
  const refreshLoop = async () => {
    try {
      await refresh();
    } finally {
      setTimeout(refreshLoop, hostOutages().length ? Math.min(INTERVAL_MS, TROUBLED_INTERVAL_MS) : INTERVAL_MS).unref?.();
    }
  };
  let waitingSince = Date.now();
  const backfillLoop = async () => {
    if (archiveWaits(waitingSince)) {
      setTimeout(backfillLoop, BACKFILL_LATER_MS).unref?.();
      return;
    }
    try {
      await backfill();
    } finally {
      const pause = ingestStatus.backfill.failed.length ? BACKFILL_AGAIN_MS : BACKFILL_EVERY_MS;
      waitingSince = Date.now() + pause;
      setTimeout(backfillLoop, pause).unref?.();
    }
  };
  setTimeout(refreshLoop, 2_000).unref?.();
  // Start the backfill after the first refresh has had time to warm the default views.
  setTimeout(backfillLoop, 60_000).unref?.();
  // Seconds of work on stored prices, in small parts.
  setTimeout(() => void batteryRanking(dayOf(Date.now())), 20_000).unref?.();
}
