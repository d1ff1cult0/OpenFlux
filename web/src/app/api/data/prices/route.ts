import { beforeZone, zoneByCode } from "@/platform/catalog";
import { handle, json, messageOf } from "@/platform/http";
import { enforce, entsoeLicense, refuseBeforeFetch } from "@/platform/licensing";
import { dayAheadPrice } from "@/platform/sources/energyCharts";
import { entsoeConfigured, entsoeDayAheadPrices } from "@/platform/sources/entsoe";
import { DAY, deliveryRange, formatDay, rangeFromQuery } from "@/platform/time";
import type { FrameOrWithheld } from "@/platform/types";

/** GET /api/data/prices?zones=BE,FR&start=YYYY-MM-DD&end=YYYY-MM-DD&source=energy-charts|entsoe; the days are delivery days, from midnight to midnight in Brussels. */
export async function GET(req: Request) {
  return handle(async () => {
    const params = new URL(req.url).searchParams;
    const asked = rangeFromQuery(params, 14, 400);
    const range = deliveryRange(asked);
    const source = params.get("source") ?? "energy-charts";
    const zones = (params.get("zones") ?? "BE").split(",").filter(Boolean).slice(0, 8);
    const frames: Record<string, FrameOrWithheld> = {};
    const errors: Record<string, string> = {};
    await Promise.all(
      zones.map(async (code) => {
        const zone = zoneByCode(code);
        if (!zone) {
          errors[code] = "unknown or unsupported bidding zone";
          return;
        }
        const tooEarly = beforeZone(code, formatDay(asked.end - DAY));
        if (tooEarly) {
          errors[code] = tooEarly;
          return;
        }
        try {
          if (source === "entsoe") {
            const refused = refuseBeforeFetch(`ENTSO-E day-ahead price ${code}`, entsoeLicense("A44"));
            if (refused) {
              frames[code] = refused;
              return;
            }
            if (!entsoeConfigured() || !zone.eic) throw new Error("ENTSO-E connector not configured");
            frames[code] = enforce(await entsoeDayAheadPrices(zone.eic, range), `ENTSO-E day-ahead price ${code}`);
          } else {
            frames[code] = enforce(await dayAheadPrice(code, range, { partial: true }), `Day-ahead price ${code}`);
          }
        } catch (e) {
          errors[code] = messageOf(e);
        }
      }),
    );
    return json({ range, source, frames, errors });
  });
}
