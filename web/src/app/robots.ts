import type { MetadataRoute } from "next";
import { requestSiteUrl } from "@/platform/siteUrl";

/** Pages may be indexed; the APIs are for programs, and each call costs the server work. */
export default async function robots(): Promise<MetadataRoute.Robots> {
  return { rules: { userAgent: "*", allow: "/", disallow: "/api/" }, sitemap: `${await requestSiteUrl()}/sitemap.xml` };
}
