/**
 * Connector: Open-Meteo weather API, https://open-meteo.com
 *
 * Licence: data CC BY 4.0, attribution "Weather data by Open-Meteo.com". The
 * free API tier is for non-commercial use; commercial deployments need an
 * Open-Meteo subscription (set OPEN_METEO_API_KEY and the customer endpoint).
 *
 * Uses the forecast endpoint with `past_days` for recent history: these are
 * archived model analyses/short-range forecasts, not station measurements,
 * and are labelled accordingly.
 */

import { cachedFetch } from "../cache";
import { alignToGrid, assess } from "../quality";
import { type Range, HOUR, MINUTE } from "../time";
import type { Frame, Series } from "../types";

export interface Location {
  name: string;
  latitude: number;
  longitude: number;
}

export const BRUSSELS: Location = { name: "Brussels", latitude: 50.85, longitude: 4.35 };

const VARIABLES: { key: string; label: string; unit: string }[] = [
  { key: "temperature_2m", label: "Temperature (2 m)", unit: "°C" },
  { key: "wind_speed_100m", label: "Wind speed (100 m)", unit: "km/h" },
  { key: "shortwave_radiation", label: "Global horizontal irradiance", unit: "W/m²" },
];

/** Hourly weather covering at most the last 92 days plus 2 forecast days. */
export async function hourlyWeather(loc: Location, range: Range): Promise<Frame> {
  const now = Date.now();
  const pastDays = Math.min(92, Math.max(1, Math.ceil((now - range.start) / (24 * HOUR))));
  const q = new URLSearchParams({
    latitude: String(loc.latitude),
    longitude: String(loc.longitude),
    hourly: VARIABLES.map((v) => v.key).join(","),
    past_days: String(pastDays),
    forecast_days: "2",
    timezone: "UTC",
  });
  const base = process.env.OPEN_METEO_BASE_URL || "https://api.open-meteo.com/v1/forecast";
  const key = process.env.OPEN_METEO_API_KEY;
  const url = `${base}?${q}${key ? `&apikey=${encodeURIComponent(key)}` : ""}`;
  // Recent weather changes as analyses update; cache for an hour, keyed by day.
  const day = new Date(now).toISOString().slice(0, 13);
  const res = await cachedFetch(`open-meteo:${q}:${day}`, url, HOUR);
  const body = JSON.parse(res.body) as { hourly: Record<string, (number | null)[]> & { time: string[] } };
  const times = body.hourly.time.map((t) => Date.parse(`${t}:00Z`));
  let duplicates = 0;
  let timestamps: number[] = [];
  const series: Series[] = VARIABLES.map((v) => {
    const aligned = alignToGrid(
      times.map((t, i) => ({ t, v: body.hourly[v.key]?.[i] ?? null })),
      range.start,
      range.end,
      60,
    );
    timestamps = aligned.timestamps;
    duplicates += aligned.duplicates;
    return { key: v.key, label: v.label, unit: v.unit, values: aligned.values };
  });
  return {
    timestamps,
    resolutionMinutes: 60,
    series,
    provenance: [
      {
        source: "Open-Meteo",
        dataset: `Hourly weather, ${loc.name} (${loc.latitude}, ${loc.longitude})`,
        endpoint: base,
        retrievedAt: new Date(res.fetchedAt).toISOString(),
        status: "forecast",
        note: "Model analyses and short-range forecasts, not station observations.",
        license: {
          text: "CC BY 4.0",
          class: "open",
          attribution: "Weather data by Open-Meteo.com (CC BY 4.0)",
          url: "https://open-meteo.com/en/licence",
        },
      },
    ],
    quality: assess(timestamps, series, duplicates, now - 30 * MINUTE),
  };
}
