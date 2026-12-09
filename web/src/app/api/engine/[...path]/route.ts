/**
 * Proxy to the OpenFlux engine server (openflux-server). Only the documented
 * engine endpoints are forwarded; everything else is rejected.
 */

const ENGINE = process.env.OPENFLUX_ENGINE_URL ?? "http://127.0.0.1:8650";
const MAX_BODY = 32 * 1024 * 1024;

const ALLOWED: { method: string; pattern: RegExp }[] = [
  { method: "GET", pattern: /^health$/ },
  { method: "GET", pattern: /^v0\/cases$/ },
  { method: "GET", pattern: /^v0\/cases\/[A-Za-z0-9_.-]+$/ },
  { method: "POST", pattern: /^v0\/powerflow$/ },
  { method: "POST", pattern: /^v0\/validation\/run$/ },
  { method: "GET", pattern: /^v0\/benchmarks\/baseline$/ },
];

async function forward(req: Request, ctx: { params: Promise<{ path: string[] }> }): Promise<Response> {
  const path = (await ctx.params).path.join("/");
  if (!ALLOWED.some((a) => a.method === req.method && a.pattern.test(path))) {
    return Response.json({ error: "not found" }, { status: 404 });
  }
  let body: string | undefined;
  if (req.method === "POST") {
    body = await req.text();
    if (body.length > MAX_BODY) return Response.json({ error: "request too large" }, { status: 413 });
  }
  try {
    const res = await fetch(`${ENGINE}/${path}`, {
      method: req.method,
      body,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      signal: AbortSignal.timeout(120_000),
    });
    return new Response(await res.text(), {
      status: res.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json(
      { error: `The OpenFlux engine is not reachable at ${ENGINE}. Start it with \`cargo run --release -p openflux-server\` or docker compose.` },
      { status: 503 },
    );
  }
}

export const GET = forward;
export const POST = forward;
