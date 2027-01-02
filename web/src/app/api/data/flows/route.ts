import { MIX_COUNTRIES } from "@/platform/catalog";
import { handle, json } from "@/platform/http";
import { enforce } from "@/platform/licensing";
import { crossBorderFlows } from "@/platform/sources/energyCharts";
import { rangeFromQuery } from "@/platform/time";

/** GET /api/data/flows?country=be&start&end: cross-border physical flows (MW, + import). */
export async function GET(req: Request) {
  return handle(async () => {
    const params = new URL(req.url).searchParams;
    const country = params.get("country") ?? "be";
    if (!MIX_COUNTRIES.some((c) => c.code === country)) throw new Error(`unsupported country ${country}`);
    const range = rangeFromQuery(params, 7, 120);
    const frame = enforce(await crossBorderFlows(country, range, { partial: true }), `Cross-border flows ${country}`);
    return json({ range, country, frame });
  });
}
