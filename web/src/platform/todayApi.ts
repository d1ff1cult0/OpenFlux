/** The answer of /api/v1/prices/today: what a thermostat, a charger or a home automation wants to know, in one request. */
import { cheapestWindow, dayOf, deliveryDay, addDays, pricesOf, summarizeDay, type HourPrice, type Prices } from "./dayPrices";
import { frameIsOpen } from "./licensing";
import { API_VERSION, apiJson, envelope, frameResponse, type DatasetInfo } from "./publicApi";
import { HOUR } from "./time";
import type { Frame } from "./types";

const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");
const round = (v: number) => Number(v.toFixed(2));
const hour = (h: HourPrice) => ({ start: iso(h.t), end: iso(h.t + HOUR), price: round(h.price) });

function dayBody(prices: Prices, date: string) {
  const s = summarizeDay(prices, deliveryDay(date));
  return s && { date, mean: round(s.mean), lowest: hour(s.cheapest), highest: hour(s.dearest), hours: s.hours.map(hour) };
}

export function todayResponse(today: Frame, tomorrow: Frame | null, info: DatasetInfo, zone: string, now: number): Response {
  const day = dayOf(now);
  const closed = [today, tomorrow].find((f) => f && !frameIsOpen(f));
  if (closed) return frameResponse(closed, info, { zone }, deliveryDay(day));
  const a = pricesOf(today);
  const b = tomorrow ? pricesOf(tomorrow) : null;
  const all: Prices = { step: a.step, points: b && b.step === a.step ? [...a.points, ...b.points] : a.points };
  const current = all.points.find((p) => p.t <= now && now < p.t + all.step);
  // 1 is the cheapest hour of today; hours of the same price share a rank.
  const hours = summarizeDay(a, deliveryDay(day))?.hours ?? [];
  const here = hours.find((h) => h.t <= now && now < h.t + HOUR);
  const rank = here ? 1 + hours.filter((h) => h.price < here.price).length : null;
  const sources = [...today.provenance, ...(b?.points.length ? tomorrow!.provenance : [])];
  const frame = { ...today, provenance: sources.filter((p, i) => sources.findIndex((q) => q.endpoint === p.endpoint && q.retrievedAt === p.retrievedAt) === i) };
  // The price of this moment holds until the end of its interval, and no cache may keep it for longer.
  const left = current ? Math.ceil((current.t + all.step - now) / 1000) : 60;
  return apiJson(
    {
      api: API_VERSION,
      ...envelope(frame, info, { zone }),
      unit: "EUR/MWh",
      time_zone: "Europe/Brussels",
      time: iso(Math.floor(now / 1000) * 1000),
      now: current ? { start: iso(current.t), end: iso(current.t + all.step), price: round(current.v), rank_of_hour_today: rank } : null,
      today: dayBody(a, day),
      tomorrow: b && dayBody(b, addDays(day, 1)),
      cheapest: [1, 2, 3, 4, 6, 8].flatMap((hours) => {
        const w = cheapestWindow(all, hours, now);
        return w ? [{ hours, start: iso(w.start), end: iso(w.end), mean: round(w.mean) }] : [];
      }),
    },
    { maxAge: Math.min(60, left) },
  );
}
