import { ENDPOINTS } from "@/platform/apiCatalog";
import { RULES } from "@/platform/openapi";
import { API_VERSION, DOCS_URL, apiHandle, apiJson, dataLimiter, preflight } from "@/platform/publicApi";

/** GET /api/v1: index of the public API. */
export async function GET(req: Request) {
  return apiHandle(req, dataLimiter, async () =>
    apiJson(
      {
        api: API_VERSION,
        documentation: DOCS_URL,
        openapi: "/api/v1/openapi.json",
        rules: RULES,
        endpoints: ENDPOINTS.map((e) => ({ method: e.method, path: e.path, summary: e.summary, ...(e.example ? { example: e.example } : {}) })),
      },
      { maxAge: 3600 },
    ),
  );
}

export const OPTIONS = preflight;
