import { caseIndex, caseLicence, caseNetwork } from "@/platform/caseLibrary";
import { API_VERSION, ApiError, apiHandle, apiJson, dataLimiter, preflight } from "@/platform/publicApi";

/** GET /api/v1/cases/{id}: one case as an openflux.network v0 document. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return apiHandle(req, dataLimiter, async () => {
    const { id } = await ctx.params;
    const network = await caseNetwork(id);
    const meta = (await caseIndex()).find((c) => c.id === id);
    if (!network || !meta) throw new ApiError(404, `unknown case ${JSON.stringify(id)}; see /api/v1/cases`);
    return apiJson({ api: API_VERSION, case: { id: meta.id, source: meta.source, description: meta.description }, licence: caseLicence(meta), network }, { maxAge: 3600 });
  });
}

export const OPTIONS = preflight;
