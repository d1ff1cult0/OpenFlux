import { openApiDocument } from "@/platform/openapi";
import { apiHandle, apiJson, dataLimiter, preflight } from "@/platform/publicApi";

/** GET /api/v1/openapi.json */
export async function GET(req: Request) {
  return apiHandle(req, dataLimiter, async () => apiJson(openApiDocument(), { maxAge: 3600 }));
}

export const OPTIONS = preflight;
