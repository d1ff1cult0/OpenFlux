import { API_VERSION, ApiError, apiHandle, apiJson, engineLimiter, preflight } from "@/platform/publicApi";
import { RateLimiter } from "@/platform/ratelimit";

const ENGINE = process.env.OPENFLUX_ENGINE_URL || "http://127.0.0.1:8650";
const MAX_BODY = 2 * 1024 * 1024;
/** All clients together: the engine is one shared process. */
const shared = new RateLimiter({ capacity: 20, perMinute: 60 });

/**
 * POST /api/v1/powerflow with an openflux.powerflow-request v0 body. The
 * network is solved in memory by openflux-server and not stored.
 */
export async function POST(req: Request) {
  return apiHandle(req, engineLimiter, async () => {
    const total = shared.take("all");
    if (!total.ok) return apiJson({ api: API_VERSION, error: { status: 503, message: "The engine is busy; retry shortly." } }, { status: 503, headers: { "Retry-After": String(total.retryAfter) } });
    if (!(req.headers.get("content-type") ?? "").includes("application/json")) throw new ApiError(415, "send the request as application/json");
    const body = await req.text();
    if (body.length > MAX_BODY) throw new ApiError(413, "request larger than 2 MB");
    try {
      JSON.parse(body);
    } catch {
      throw new ApiError(400, "body is not valid JSON");
    }
    let res: Response;
    try {
      res = await fetch(`${ENGINE}/v0/powerflow`, { method: "POST", body, headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(60_000) });
    } catch {
      throw new ApiError(503, "the engine is not available right now");
    }
    if (!res.ok) throw new ApiError(503, "the engine is not available right now");
    // The engine answers 200 with the outcome in result.status; only a malformed request is a client error here.
    const result = JSON.parse(await res.text()) as { status?: string };
    return apiJson(
      { api: API_VERSION, licence: { engine: "OpenFlux, Apache-2.0", network: "as supplied in the request; not stored" }, result },
      { status: result.status === "bad_request" ? 400 : 200 },
    );
  });
}

export const OPTIONS = preflight;
