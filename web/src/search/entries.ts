import { spoken } from "../learn/model";
import { TOPICS, topicPath } from "../learn/practiceTopics";
import { listCourses, loadChapter } from "../learn/store";
import { caseIndex, caseTitle } from "../platform/caseLibrary";
import { OPEN_PRICE_ZONES, pricePath } from "../platform/catalog";
import { PILLARS } from "../site";
import type { Entry } from "./match";

/** Every public page, with what it is about. Private courses are not in it. */
export async function entries(): Promise<Entry[]> {
  const tools = PILLARS.flatMap((p) =>
    p.items
      .filter((i) => !i.planned)
      .map((i): Entry => ({ href: i.href, title: i.label, kind: i.within === "/engineer/calculators" ? "Calculator" : p.id === "engineer" ? "Tool" : p.id === "explore" ? "Data" : "Page", also: i.search, text: i.summary })),
  );
  const lessons = listCourses()
    .filter((c) => c.meta.visibility === "public")
    .flatMap((course) =>
      course.meta.chapters.map((c): Entry => {
        const sections = loadChapter(course, c.id)?.sections ?? [];
        return { href: `/learn/${course.meta.id}/${c.id}`, title: c.title, kind: course.meta.id === "guides" ? "Guide" : "Lesson", text: c.summary ?? "", sections: sections.map((s) => [spoken(s.c), s.id]) };
      }),
    );
  const networks = (await caseIndex()).map((c): Entry => ({ href: `/engineer/networks/${c.id}`, title: caseTitle(c), kind: "Network", text: `${c.buses} buses, ${c.branches} branches. Data, solution and download for MATPOWER and PSS/E.` }));
  const practice = TOPICS.map((t): Entry => ({ href: topicPath(t.id), title: `Practice: ${t.title}`, kind: "Practice", also: t.search, text: t.summary }));
  const prices = OPEN_PRICE_ZONES.map((z): Entry => ({ href: pricePath(z), title: `Electricity price ${z.name}`, kind: "Data", also: `${z.code} today tomorrow`, text: "Every hour of today and tomorrow, the cheapest hours to come, and month by month." }));
  return [...tools, ...lessons, ...practice, ...prices, ...networks, { href: "/about", title: "About OpenFlux", kind: "Page", text: "Who makes it, and how to contribute." }];
}
