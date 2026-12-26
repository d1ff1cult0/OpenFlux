/**
 * What the public API offers: one entry per endpoint. The index route, the
 * OpenAPI document and the documentation page are generated from this list.
 */

import { MIX_COUNTRIES, OPEN_PRICE_ZONES } from "./catalog";
import { WEATHER_LOCATIONS } from "./sources/openMeteo";
import type { DatasetInfo } from "./publicApi";

const ALIGNED =
  "Values as published by the source, placed on a regular UTC interval grid at the coarsest resolution present in the period (finer intervals averaged into it); intervals without data are null.";

export interface ApiEndpoint {
  method: "GET" | "POST";
  path: string;
  summary: string;
  /** Query parameters (GET) with allowed values where they are a closed list. */
  params?: { name: string; description: string; values?: string[]; required?: boolean }[];
  /** Whether the answer has a form of its own, and not that of a series. */
  own?: boolean;
  dataset?: DatasetInfo & { source: string; licence: string; attribution: string };
  example?: string;
  /** What a POST request carries: a format of spec/formats.md. */
  body?: string;
}

export const ZONE_CODES = OPEN_PRICE_ZONES.map((z) => z.code);
export const COUNTRY_CODES = MIX_COUNTRIES.map((c) => c.code);
export const LOCATION_IDS = WEATHER_LOCATIONS.map((l) => l.id);

const FORMAT_PARAM = { name: "format", description: "json (default), or csv with the source and the licence in lines that start with #.", values: ["json", "csv"] };

const RANGE_PARAMS = [
  { name: "start", description: "First day, YYYY-MM-DD (UTC). Default: 7 days before end." },
  { name: "end", description: "Last day, inclusive, YYYY-MM-DD (UTC). Default: today. At most 93 days per request." },
  FORMAT_PARAM,
];

const PRICE_RANGE_PARAMS = RANGE_PARAMS.map((p) => (p.name === "end" ? { ...p, description: p.description.replace("93 days", "366 days") } : p));

export const DATASETS = {
  price: {
    id: "day-ahead-price",
    changes: ALIGNED,
    source: "Bundesnetzagentur | SMARD.de, via the Energy-Charts API (Fraunhofer ISE), or directly while that API does not answer",
    licence: "CC BY 4.0, checked on every upstream response",
    attribution: "Bundesnetzagentur | SMARD.de, via Energy-Charts.info",
  },
  generation: {
    id: "generation",
    changes: ALIGNED,
    source: "Energy-Charts API (Fraunhofer ISE), public net generation and load; while that API does not answer, Elia Open Data (Belgium) and SMARD.de (Germany, Austria)",
    licence: "CC BY 4.0, checked on every upstream response",
    attribution: "Energy-Charts.info, or the source named in the response",
  },
  flows: {
    id: "cross-border-flows",
    changes: `${ALIGNED} Converted from GW to MW where the source reports GW. Positive values are imports.`,
    source: "Energy-Charts API (Fraunhofer ISE), cross-border physical flows; while that API does not answer, Elia Open Data (Belgium)",
    licence: "CC BY 4.0, checked on every upstream response",
    attribution: "Energy-Charts.info, or the source named in the response",
  },
  weather: {
    id: "weather",
    changes:
      "Hourly values as returned by the Open-Meteo forecast API for the location's coordinates (model analyses for past hours, forecasts for future hours, both revised with every model run), placed on a regular UTC grid; hours without data are null. Values unchanged.",
    attributionUrl: "https://open-meteo.com/",
    source: "Open-Meteo.com, model data of national weather services (listed at open-meteo.com/en/licence)",
    licence: "CC BY 4.0",
    attribution: "Weather data by Open-Meteo.com, with a link to https://open-meteo.com/",
  },
} as const;

export const ENDPOINTS: ApiEndpoint[] = [
  { method: "GET", path: "/api/v1", summary: "This index: endpoints, limits and licence rules." },
  { method: "GET", path: "/api/v1/openapi.json", summary: "OpenAPI 3.1 description of the API." },
  {
    method: "GET",
    path: "/api/v1/prices/day-ahead",
    summary: "Day-ahead electricity prices of one bidding zone (EUR/MWh).",
    params: [{ name: "zone", description: "Bidding zone.", values: ZONE_CODES, required: true }, ...PRICE_RANGE_PARAMS],
    dataset: DATASETS.price,
    example: "/api/v1/prices/day-ahead?zone=BE&start=2026-11-01&end=2026-11-07",
  },
  {
    method: "GET",
    path: "/api/v1/prices/today",
    summary:
      "The day-ahead price of one bidding zone at this moment, every hour of today and tomorrow, and the cheapest 1, 2, 3, 4, 6 and 8 hours in a row to come (EUR/MWh, days in Brussels time). Tomorrow is null until its prices are published, at about 13:00.",
    params: [{ name: "zone", description: "Bidding zone.", values: ZONE_CODES, required: true }],
    dataset: DATASETS.price,
    own: true,
    example: "/api/v1/prices/today?zone=BE",
  },
  {
    method: "GET",
    path: "/api/v1/generation",
    summary: "Public net electricity generation by source and load of one country (MW, shares in %).",
    params: [{ name: "country", description: "Country.", values: COUNTRY_CODES, required: true }, ...RANGE_PARAMS],
    dataset: DATASETS.generation,
    example: "/api/v1/generation?country=be&start=2026-11-01&end=2026-11-07",
  },
  {
    method: "GET",
    path: "/api/v1/flows",
    summary: "Cross-border physical flows of one country per neighbour (MW, positive = import).",
    params: [{ name: "country", description: "Country.", values: COUNTRY_CODES, required: true }, ...RANGE_PARAMS],
    dataset: DATASETS.flows,
    example: "/api/v1/flows?country=be&start=2026-11-01&end=2026-11-07",
  },
  {
    method: "GET",
    path: "/api/v1/weather",
    summary: "Hourly temperature (2 m), wind speed (100 m) and global horizontal irradiance at a capital, from weather models: the last 70 days and the next 6.",
    params: [
      { name: "location", description: "Location.", values: LOCATION_IDS, required: true },
      { name: "start", description: "First day, YYYY-MM-DD (UTC), at most 70 days ago. Default: 7 days before end." },
      { name: "end", description: "Last day, inclusive, YYYY-MM-DD (UTC), at most 6 days ahead. Default: today." },
      FORMAT_PARAM,
    ],
    dataset: DATASETS.weather,
    example: "/api/v1/weather?location=brussels",
  },
  {
    method: "GET",
    path: "/api/v1/cases",
    summary: "The network case library: PGLib-OPF benchmark cases (CC BY 4.0) and OpenFlux test cases (Apache-2.0).",
    example: "/api/v1/cases",
  },
  {
    method: "GET",
    path: "/api/v1/cases/{id}",
    summary: "One case as an openflux.network v0 document, with its licence.",
    example: "/api/v1/cases/pglib_case14_ieee",
  },
  {
    method: "POST",
    path: "/api/v1/powerflow",
    summary: "Solve an AC or DC power flow with the OpenFlux engine. Body: an openflux.powerflow-request v0 document (at most 2 MB).",
    body: "openflux.powerflow-request v0",
  },
  {
    method: "POST",
    path: "/api/v1/balance",
    summary:
      "Set the generators so that together they cover the load and the losses, each in proportion to the room it has left, and return the network with the new set points. Body: an openflux.balance-request v0 document (at most 2 MB).",
    body: "openflux.balance-request v0",
  },
];
