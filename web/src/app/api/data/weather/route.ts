import { handle, json } from "@/platform/http";
import { enforce } from "@/platform/licensing";
import { BRUSSELS, hourlyWeather } from "@/platform/sources/openMeteo";
import { rangeFromQuery } from "@/platform/time";

/** GET /api/data/weather?start&end — hourly weather for Brussels (last 92 days max). */
export async function GET(req: Request) {
  return handle(async () => {
    const range = rangeFromQuery(new URL(req.url).searchParams, 7, 92);
    return json({ range, frame: enforce(await hourlyWeather(BRUSSELS, range), "Weather Brussels") });
  });
}
