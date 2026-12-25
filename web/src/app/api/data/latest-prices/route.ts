import { OPEN_PRICE_ZONES } from "@/platform/catalog";
import { latestDeliveryDay } from "@/platform/analytics";
import { handle, json } from "@/platform/http";
import { enforce } from "@/platform/licensing";
import { dayAheadPrice } from "@/platform/sources/energyCharts";
import { DAY, startOfDayUtc } from "@/platform/time";
import { isWithheld } from "@/platform/types";

/**
 * GET /api/data/latest-prices
 * For each zone: average day-ahead price of the most recent complete delivery
 * day in Brussels time with data (tomorrow once the auction has cleared, otherwise today; an
 * earlier day of the last week if the source has not answered since), plus the
 * price of the current interval.
 */
const LOOK_BACK_DAYS = 7;

export async function GET() {
  return handle(async () => {
    const now = Date.now();
    const range = { start: startOfDayUtc(now) - LOOK_BACK_DAYS * DAY, end: startOfDayUtc(now) + 2 * DAY };
    const zones = await Promise.all(
      OPEN_PRICE_ZONES.map(async (z) => {
        try {
          const f = enforce(await dayAheadPrice(z.code, range), `Day-ahead price ${z.code}`);
          if (isWithheld(f)) return { code: z.code, name: z.name, withheld: f };
          const s = f.series[0];
          const step = f.resolutionMinutes * 60_000;
          const idxNow = f.timestamps.findIndex((t) => t <= now && now < t + step);
          const days = Array.from({ length: LOOK_BACK_DAYS + 2 }, (_, i) => startOfDayUtc(now) + (1 - i) * DAY);
          return {
            code: z.code,
            name: z.name,
            current: idxNow >= 0 ? s.values[idxNow] : null,
            day: latestDeliveryDay(f.timestamps, s.values, step, days),
            provenance: f.provenance,
          };
        } catch (e) {
          return { code: z.code, name: z.name, error: (e as Error).message };
        }
      }),
    );
    return json({ generatedAt: new Date(now).toISOString(), zones }, { maxAge: 300 });
  });
}
