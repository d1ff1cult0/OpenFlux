/** OpenAPI 3.1 document of the public API, generated from apiCatalog. */

import { ENDPOINTS } from "./apiCatalog";
import { API_VERSION, EARLIEST, MAX_DAYS, MAX_PRICE_DAYS } from "./publicApi";

export const RULES = [
  "Only openly licensed data is served (CC BY 4.0 or more permissive). The licence is checked on every upstream response; data that is not open is answered with HTTP 451 and the licence statement instead of the values.",
  "Every data response carries licence.attribution, licence.url and licence.changes. When you publish or pass on the data, give that attribution, link the licence and say what was changed, as CC BY 4.0 requires.",
  `One zone or country per request, at most ${MAX_DAYS} days (${MAX_PRICE_DAYS} for prices), no data before ${EARLIEST}. Data comes from OpenFlux's archive, which fetches each month from the provider once; please cache on your side too.`,
  "ENTSO-E day-ahead prices and other market data whose owners do not allow redistribution are not available.",
  "Weather data comes from Open-Meteo.com (CC BY 4.0): wherever you show it, credit Open-Meteo.com with a link to https://open-meteo.com/ (licence.attribution_url). Open-Meteo's free service is for non-commercial use; for commercial use of large amounts, use Open-Meteo directly under its own terms.",
  "Rate limits per client: data and cases 60 requests per minute (bursts of 30); power flow and balancing together 10 per minute (bursts of 5). Exceeding them returns HTTP 429 with Retry-After.",
];

const DATA_SCHEMA = {
  type: "object",
  required: ["api", "dataset", "licence", "provenance", "timestamps", "series"],
  properties: {
    api: { const: API_VERSION },
    dataset: { type: "string" },
    request: { type: "object", additionalProperties: { type: "string" } },
    licence: {
      type: "object",
      properties: {
        name: { type: "string" },
        url: { type: "string" },
        attribution: { type: "array", items: { type: "string" } },
        attribution_url: { type: "string", description: "Link the provider asks to show next to its data, if any." },
        changes: { type: "string" },
        notice: { type: "string" },
      },
    },
    provenance: { type: "array", items: { type: "object" } },
    resolution_minutes: { type: "integer" },
    timestamps: { type: "array", items: { type: "string", format: "date-time" }, description: "Interval start times, UTC." },
    series: {
      type: "array",
      items: {
        type: "object",
        properties: { key: { type: "string" }, label: { type: "string" }, unit: { type: "string" }, values: { type: "array", items: { type: ["number", "null"] } } },
      },
    },
    quality: { type: "object" },
  },
};

const HOUR_SCHEMA = { type: "object", properties: { start: { type: "string", format: "date-time" }, end: { type: "string", format: "date-time" }, price: { type: "number" } } };
const DAY_SCHEMA = { type: ["object", "null"], properties: { date: { type: "string", format: "date" }, mean: { type: "number" }, lowest: HOUR_SCHEMA, highest: HOUR_SCHEMA, hours: { type: "array", items: HOUR_SCHEMA } } };
const { api, dataset, request, licence, provenance } = DATA_SCHEMA.properties;
const TODAY_SCHEMA = {
  type: "object",
  properties: {
    ...{ api, dataset, request, licence, provenance },
    unit: { const: "EUR/MWh" },
    time_zone: { const: "Europe/Brussels" },
    time: { type: "string", format: "date-time" },
    now: { type: ["object", "null"], properties: { ...HOUR_SCHEMA.properties, rank_of_hour_today: { type: ["integer", "null"], description: "1 when this is the cheapest hour of today." } } },
    today: DAY_SCHEMA,
    tomorrow: DAY_SCHEMA,
    cheapest: { type: "array", items: { type: "object", properties: { hours: { type: "integer" }, start: { type: "string", format: "date-time" }, end: { type: "string", format: "date-time" }, mean: { type: "number" } } } },
  },
};

const ERROR = { description: "Error", content: { "application/json": { schema: { type: "object", properties: { api: { type: "string" }, error: { type: "object" } } } } } };

export function openApiDocument() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const e of ENDPOINTS) {
    const op: Record<string, unknown> = {
      summary: e.summary,
      parameters: (e.params ?? []).map((p) => ({
        name: p.name,
        in: "query",
        required: !!p.required,
        description: p.description,
        schema: p.values ? { type: "string", enum: p.values } : { type: "string", ...(p.name === "start" || p.name === "end" ? { format: "date" } : {}) },
      })),
      responses: {
        "200": { description: "OK", content: { "application/json": { schema: e.own ? TODAY_SCHEMA : e.dataset ? DATA_SCHEMA : { type: "object" } }, ...(e.dataset && !e.own ? { "text/csv": { schema: { type: "string" } } } : {}) } },
        "400": ERROR,
        "429": ERROR,
        ...(e.dataset ? { "451": { ...ERROR, description: "Not licensed for public redistribution" }, "503": ERROR } : {}),
      },
    };
    if (e.path.includes("{id}")) (op.parameters as unknown[]).push({ name: "id", in: "path", required: true, schema: { type: "string", pattern: "^[a-z0-9_]+$" } });
    if (e.method === "POST")
      op.requestBody = { required: true, description: `${e.body} (see spec/formats.md in the repository).`, content: { "application/json": { schema: { type: "object", required: ["network"] } } } };
    paths[e.path] = { ...(paths[e.path] ?? {}), [e.method.toLowerCase()]: op };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "OpenFlux API",
      version: "1",
      description: RULES.join("\n\n"),
      license: { name: "Apache-2.0 (software); data under the licence stated in each response", url: "https://www.apache.org/licenses/LICENSE-2.0" },
    },
    servers: [{ url: "/" }],
    paths,
  };
}
