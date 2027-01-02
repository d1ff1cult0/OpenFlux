import type { MetadataRoute } from "next";
import { listCourses } from "@/learn/store";
import { TOPICS, topicPath } from "@/learn/practiceTopics";
import { PRINT_BUSES } from "@/engine/networkDiagram";
import { caseIndex } from "@/platform/caseLibrary";
import { OPEN_PRICE_ZONES, pricePath } from "@/platform/catalog";
import { homeBatteryPaths, localPricePaths } from "@/platform/priceLang";
import { requestSiteUrl } from "@/platform/siteUrl";
import { PILLARS } from "@/site";

/** Every public page: the pillars, their tools and the open courses. Private courses are never listed. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = await requestSiteUrl();
  const pages = ["/", ...PILLARS.flatMap((p) => [p.href, ...p.items.filter((i) => !i.planned).map((i) => i.href)]), "/about"];
  const lessons = listCourses()
    .filter((c) => c.meta.visibility === "public")
    .flatMap((c) => [`/learn/${c.meta.id}`, ...c.meta.chapters.map((x) => `/learn/${c.meta.id}/${x.id}`)]);
  const cases = await caseIndex();
  const networks = cases.map((c) => `/engineer/networks/${c.id}`);
  const diagrams = new Map(cases.filter((c) => c.buses <= PRINT_BUSES).map((c) => [`/engineer/networks/${c.id}`, `${base}/engineer/networks/${c.id}/diagram.svg`]));
  return [...new Set([...pages, ...OPEN_PRICE_ZONES.map(pricePath), ...localPricePaths, ...homeBatteryPaths, ...TOPICS.map((t) => topicPath(t.id)), ...lessons, ...networks])].map((path) => ({
    url: `${base}${path}`,
    ...(diagrams.has(path) && { images: [diagrams.get(path)!] }),
  }));
}
