import { MIX_COUNTRIES } from "../platform/catalog";
import type { Profile } from "./series";

/** The measured load of a country as a load profile, from the platform's own open-data API. */

export interface CountryMonth {
  /** Code of MIX_COUNTRIES. */
  country: string;
  /** YYYY-MM. */
  month: string;
}

export const COUNTRIES = MIX_COUNTRIES;
export const countryName = (code: string) => COUNTRIES.find((c) => c.code === code)?.name ?? code;

const NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthName = (month: string) => `${NAMES[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;

/** The last `count` complete months (UTC), latest first. */
export function pastMonths(now: number, count: number): string[] {
  const d = new Date(now);
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1 - i, 1)).toISOString().slice(0, 7));
}

export function parseCountryMonth(country: string | undefined, month: string | undefined): CountryMonth | null {
  if (!country || !COUNTRIES.some((c) => c.code === country)) return null;
  return month && /^20\d\d-(0[1-9]|1[0-2])$/.test(month) && month >= "2015-01" ? { country, month } : null;
}

/** What is used of a response of GET /api/v1/generation. */
export interface GenerationResponse {
  timestamps: string[];
  series: { key: string; values: (number | null)[] }[];
  licence: { name: string; url: string; attribution: string[]; changes: string };
  provenance: { retrieved_at: string }[];
}

/** Load factors with a peak of 1. Intervals without a value are left out and counted. */
export function toProfile({ country, month }: CountryMonth, r: GenerationResponse): Profile {
  const load = r.series.find((s) => s.key === "Load")?.values ?? [];
  const rows = r.timestamps.flatMap((t, i) => {
    const mw = load[i];
    return typeof mw === "number" && mw > 0 ? [{ time: t.slice(0, 16).replace("T", " "), mw }] : [];
  });
  const name = `load of ${countryName(country)}, ${monthName(month)}`;
  if (!rows.length) throw new Error(`the source has no ${name}`);
  const peak = rows.reduce((m, x) => Math.max(m, x.mw), 0);
  return {
    name,
    status: "measured",
    csv: `time,load\n${rows.map((x) => `${x.time},${(x.mw / peak).toFixed(6)}`).join("\n")}\n`,
    source: {
      attribution: r.licence.attribution.join("; "),
      licence: r.licence.name,
      licence_url: r.licence.url,
      retrieved_at: r.provenance[0]?.retrieved_at,
      peak_mw: peak,
      missing_intervals: r.timestamps.length - rows.length,
      changes: `${r.licence.changes} Then divided by the peak of the month and applied to the loads of another network.`,
    },
  };
}

export async function fetchCountryLoad(at: CountryMonth, signal?: AbortSignal): Promise<Profile> {
  const [y, m] = at.month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const res = await fetch(`/api/v1/generation?country=${at.country}&start=${at.month}-01&end=${last}`, { signal });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) throw new Error(body?.error?.message ?? `the load data is not available (HTTP ${res.status})`);
  return toProfile(at, body as GenerationResponse);
}
