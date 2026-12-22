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

import { envString } from "../env";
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

/** Fixed locations offered by the public API (one per country with energy data), so upstream calls stay bounded. */
export const WEATHER_LOCATIONS: (Location & { id: string })[] = [
  { id: "brussels", ...BRUSSELS },
  { id: "amsterdam", name: "Amsterdam", latitude: 52.37, longitude: 4.89 },
  { id: "paris", name: "Paris", latitude: 48.86, longitude: 2.35 },
  { id: "berlin", name: "Berlin", latitude: 52.52, longitude: 13.4 },
  { id: "vienna", name: "Vienna", latitude: 48.21, longitude: 16.37 },
  { id: "bern", name: "Bern", latitude: 46.95, longitude: 7.45 },
  { id: "warsaw", name: "Warsaw", latitude: 52.23, longitude: 21.01 },
];

/** Days of history and forecast in the one window fetched per location and hour. */
export const PAST_DAYS = 92;
export const FORECAST_DAYS = 7;

const VARIABLES: { key: string; label: string; unit: string }[] = [
  { key: "temperature_2m", label: "Temperature (2 m)", unit: "°C" },
  { key: "wind_speed_100m", label: "Wind speed (100 m)", unit: "km/h" },
  { key: "shortwave_radiation", label: "Global horizontal irradiance", unit: "W/m²" },
];

/**
 * Hourly weather within the last 92 days and the next 7. Every call fetches
 * the same full window for the location, at most once an hour, and cuts the
 * range out of it: one upstream request per location and hour whatever the
 * callers ask for (Open-Meteo's free tier allows 600 a minute, 10 000 a day).
 * History from the forecast endpoint reaches back about 73 days; older hours
 * come back empty and show up as gaps in the quality report.
 */
/** Forecast endpoint (OPEN_METEO_BASE_URL); commercial deployments set their own. */
export function forecastUrl(): string {
  return envString("OPEN_METEO_BASE_URL", "https://api.open-meteo.com/v1/forecast");
}

export async function hourlyWeather(loc: Location, range: Range): Promise<Frame> {
  const now = Date.now();
  const q = new URLSearchParams({
    latitude: String(loc.latitude),
    longitude: String(loc.longitude),
    hourly: VARIABLES.map((v) => v.key).join(","),
    past_days: String(PAST_DAYS),
    forecast_days: String(FORECAST_DAYS),
    timezone: "UTC",
  });
  const key = envString("OPEN_METEO_API_KEY", "");
  const url = `${forecastUrl()}?${q}${key ? `&apikey=${encodeURIComponent(key)}` : ""}`;
  // Analyses and forecasts change with every model run: refresh after an hour. One key per
  // location, so the row is replaced in place and stays available as a fallback when the
  // service cannot be reached.
  const res = await cachedFetch(`open-meteo:${q}`, url, HOUR);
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
        endpoint: forecastUrl(),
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
