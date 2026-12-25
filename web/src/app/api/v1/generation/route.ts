import { COUNTRY_CODES, DATASETS } from "@/platform/apiCatalog";
import { ApiError, apiFormat, apiHandle, apiRange, dataLimiter, frameResponse, preflight } from "@/platform/publicApi";
import { publicPower } from "@/platform/sources/energyCharts";

/** GET /api/v1/generation?country=be&start=YYYY-MM-DD&end=YYYY-MM-DD */
export async function GET(req: Request) {
  return apiHandle(req, dataLimiter, async () => {
    const params = new URL(req.url).searchParams;
    const country = params.get("country") ?? "";
    if (!COUNTRY_CODES.includes(country)) throw new ApiError(400, `country must be one of ${COUNTRY_CODES.join(", ")}`);
    const range = apiRange(params);
    return frameResponse(await publicPower(country, range), DATASETS.generation, { country, start: range.startDay, end: range.endDay }, range, apiFormat(params));
  });
}

export const OPTIONS = preflight;
