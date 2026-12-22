import { headers } from "next/headers";
import { envString } from "./env";

/**
 * Public address of this site. `OPENFLUX_SITE_URL` wins; otherwise the address
 * the request came in on, as the reverse proxy reports it.
 */
export async function requestSiteUrl(): Promise<string> {
  const fixed = envString("OPENFLUX_SITE_URL", "");
  if (fixed) return new URL(fixed).origin;
  const h = await headers();
  const sent = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const host = /^[a-z0-9.:[\]-]+$/i.test(sent) ? sent : "localhost:3000";
  const local = /^(localhost|127\.|\[::1\])/.test(host);
  const proto = h.get("x-forwarded-proto") ?? (local ? "http" : "https");
  return `${proto === "http" ? "http" : "https"}://${host}`;
}
