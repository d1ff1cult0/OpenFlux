/** Helpers for route handlers: uniform JSON errors and cache headers. */

import { UpstreamError } from "./cache";

export function json(data: unknown, init?: { status?: number; maxAge?: number }): Response {
  return Response.json(data, {
    status: init?.status ?? 200,
    headers: { "Cache-Control": `private, max-age=${init?.maxAge ?? 60}` },
  });
}

export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    const err = e as Error;
    const status = err instanceof UpstreamError ? 502 : 400;
    // No request details are logged (privacy by design); only the failure.
    console.error(`[api] ${err.message}`);
    return Response.json({ error: err.message }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
