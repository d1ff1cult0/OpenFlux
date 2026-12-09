import { caseIndex, caseLicence } from "@/platform/caseLibrary";
import { API_VERSION, apiHandle, apiJson, dataLimiter, preflight } from "@/platform/publicApi";

/** GET /api/v1/cases: the network case library with licences. */
export async function GET(req: Request) {
  return apiHandle(req, dataLimiter, async () => {
    const cases = (await caseIndex()).map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      buses: c.buses,
      branches: c.branches,
      source: c.source,
      licence: caseLicence(c),
      url: `/api/v1/cases/${c.id}`,
    }));
    return apiJson({ api: API_VERSION, cases }, { maxAge: 3600 });
  });
}

export const OPTIONS = preflight;
