import { DATASETS, ZONE_CODES } from "@/platform/apiCatalog";
import { addDays, dayOf, deliveryDay } from "@/platform/dayPrices";
import { ApiError, apiHandle, dataLimiter, preflight } from "@/platform/publicApi";
import { dayAheadPrice } from "@/platform/sources/energyCharts";
import { todayResponse } from "@/platform/todayApi";

/** GET /api/v1/prices/today?zone=BE */
export async function GET(req: Request) {
  return apiHandle(req, dataLimiter, async () => {
    const zone = new URL(req.url).searchParams.get("zone") ?? "";
    if (!ZONE_CODES.includes(zone)) throw new ApiError(400, `zone must be one of ${ZONE_CODES.join(", ")}`);
    const now = Date.now();
    const today = dayOf(now);
    const [a, b] = await Promise.all([
      dayAheadPrice(zone, deliveryDay(today)),
      // Before the auction there may be nothing to fetch, which is no error.
      dayAheadPrice(zone, deliveryDay(addDays(today, 1))).catch(() => null),
    ]);
    return todayResponse(a, b, { ...DATASETS.price, changes: "Prices per hour are the mean of the prices of its intervals; means, lowest and highest hours and the cheapest hours are calculated from the published prices." }, zone, now);
  });
}

export const OPTIONS = preflight;
