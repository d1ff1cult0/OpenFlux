import { DATASETS, ZONE_CODES } from "@/platform/apiCatalog";
import { ApiError, MAX_PRICE_DAYS, apiFormat, apiHandle, apiRange, dataLimiter, frameResponse, preflight } from "@/platform/publicApi";
import { dayAheadPrice } from "@/platform/sources/energyCharts";

/** GET /api/v1/prices/day-ahead?zone=BE&start=YYYY-MM-DD&end=YYYY-MM-DD */
export async function GET(req: Request) {
  return apiHandle(req, dataLimiter, async () => {
    const params = new URL(req.url).searchParams;
    const zone = params.get("zone") ?? "";
    if (!ZONE_CODES.includes(zone)) throw new ApiError(400, `zone must be one of ${ZONE_CODES.join(", ")}`);
    const range = apiRange(params, Date.now(), { maxDays: MAX_PRICE_DAYS });
    return frameResponse(await dayAheadPrice(zone, range), DATASETS.price, { zone, start: range.startDay, end: range.endDay }, range, apiFormat(params));
  });
}

export const OPTIONS = preflight;
