import { MIX_COUNTRIES, OPEN_PRICE_ZONES } from "./catalog";
import { crossBorderFlows, dayAheadPrice, publicPower } from "./sources/energyCharts";
import { DAY, startOfDayUtc } from "./time";

/**
 * Scheduled ingestion. Upstream APIs are rate-limited, so instead of letting
 * the first visitor wait for a cold fetch, a background loop refreshes the
 * datasets shown by default (latest prices for every open zone, last week of
 * mix and flows per country) into the response cache. Only openly licensed
 * sources are ingested; licence enforcement still happens per request.
 */
// Empty or invalid values fall back to the default; never loop faster than once a minute.
const INTERVAL_MS = Math.max(60_000, Number(process.env.OPENFLUX_INGEST_INTERVAL_MS) || 15 * 60_000);

export interface IngestStatus {
  lastRunStartedAt: string | null;
  lastRunFinishedAt: string | null;
  ok: number;
  failed: { dataset: string; error: string }[];
}
// Shared through globalThis: instrumentation and route handlers may be bundled as separate module instances.
const g = globalThis as unknown as { __openfluxIngest?: IngestStatus; __openfluxIngestStarted?: boolean };
export const ingestStatus: IngestStatus = (g.__openfluxIngest ??= { lastRunStartedAt: null, lastRunFinishedAt: null, ok: 0, failed: [] });

async function runOnce(): Promise<void> {
  const now = Date.now();
  const today = startOfDayUtc(now);
  const recent = { start: today - 2 * DAY, end: today + 2 * DAY };
  const week = { start: today - 6 * DAY, end: today + DAY };
  const jobs: [string, () => Promise<unknown>][] = [
    ...OPEN_PRICE_ZONES.map((z) => [`price ${z.code}`, () => dayAheadPrice(z.code, recent)] as [string, () => Promise<unknown>]),
    ...MIX_COUNTRIES.flatMap((c) => [
      [`mix ${c.code}`, () => publicPower(c.code, week)] as [string, () => Promise<unknown>],
      [`flows ${c.code}`, () => crossBorderFlows(c.code, week)] as [string, () => Promise<unknown>],
    ]),
  ];
  ingestStatus.lastRunStartedAt = new Date().toISOString();
  ingestStatus.ok = 0;
  ingestStatus.failed = [];
  // Sequential on purpose: politeness towards upstream is enforced per host in the cache layer as well.
  for (const [name, job] of jobs) {
    try {
      await job();
      ingestStatus.ok++;
    } catch (e) {
      ingestStatus.failed.push({ dataset: name, error: (e as Error).message });
    }
  }
  ingestStatus.lastRunFinishedAt = new Date().toISOString();
  console.log(`[ingest] ${ingestStatus.ok}/${jobs.length} datasets refreshed${ingestStatus.failed.length ? `, ${ingestStatus.failed.length} failed` : ""}`);
}

export function startIngestion(): void {
  if (g.__openfluxIngestStarted) return;
  g.__openfluxIngestStarted = true;
  const loop = async () => {
    try {
      await runOnce();
    } finally {
      setTimeout(loop, INTERVAL_MS).unref?.();
    }
  };
  setTimeout(loop, 2_000).unref?.();
}
