import { DATASETS, LOCATION_IDS } from "@/platform/apiCatalog";
import { ApiError, WEATHER_AHEAD_DAYS, WEATHER_PAST_DAYS, apiFormat, apiHandle, apiRange, dataLimiter, frameResponse, preflight } from "@/platform/publicApi";
import { WEATHER_LOCATIONS, hourlyWeather } from "@/platform/sources/openMeteo";
import { DAY, startOfDayUtc } from "@/platform/time";

/** GET /api/v1/weather?location=brussels&start=YYYY-MM-DD&end=YYYY-MM-DD */
export async function GET(req: Request) {
  return apiHandle(req, dataLimiter, async () => {
    const params = new URL(req.url).searchParams;
    const loc = WEATHER_LOCATIONS.find((l) => l.id === params.get("location"));
    if (!loc) throw new ApiError(400, `location must be one of ${LOCATION_IDS.join(", ")}`);
    const now = Date.now();
    const range = apiRange(params, now, { earliest: startOfDayUtc(now) - WEATHER_PAST_DAYS * DAY, aheadDays: WEATHER_AHEAD_DAYS });
    return frameResponse(await hourlyWeather(loc, range), DATASETS.weather, { location: loc.id, start: range.startDay, end: range.endDay }, range, apiFormat(params), 900);
  });
}

export const OPTIONS = preflight;
