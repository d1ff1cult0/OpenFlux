/** Helpers for route handlers: uniform JSON errors and cache headers. */

import { UpstreamError } from "./cache";

export function json(data: unknown, init?: { status?: number; maxAge?: number }): Response {
  return Response.json(data, {
    status: init?.status ?? 200,
    headers: { "Cache-Control": `private, max-age=${init?.maxAge ?? 60}` },
  });
}

/** What a visitor can do about it, and not which request failed: that is in the log. */
const NOT_ANSWERING = "the source does not answer at the moment, and OpenFlux has not stored this period yet. Choose an earlier period, or try again later.";
export const messageOf = (e: unknown) => (e instanceof UpstreamError ? NOT_ANSWERING : (e as Error).message);

export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    const err = e as Error;
    const status = err instanceof UpstreamError ? 503 : 400;
    // No request details are logged (privacy by design); only the failure.
    console.error(`[api] ${err.message}`);
    return Response.json({ error: messageOf(err) }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
