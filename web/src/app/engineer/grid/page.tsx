import type { Metadata } from "next";
import { parseGridQuery } from "@/engine/gridLink";
import { findCourse } from "@/learn/store";
import { pageMetadata } from "@/site";
import { GridWorkbenchView } from "@/views/GridWorkbench";

export const metadata: Metadata = pageMetadata("/engineer/grid");

/**
 * Query parameters: `case` preselects a library case, `out=3,17` takes these
 * branches (1-based positions) out of service, `balance=1` balances its
 * generation; `add`, `set`, `load`, `method` and `qlimits` hold what "Copy link"
 * saw (engine/gridLink.ts). `from=handoff` opens the network that a lesson or the
 * converter left in this tab (engine/handoff.ts), and `lesson=<course>/<chapter>`
 * shows a link back to that lesson (resolved here, so only real lessons are linked).
 */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  let lesson: { href: string; title: string } | undefined;
  const [courseId, chapterId] = (one(q.lesson) ?? "").split("/");
  if (courseId && chapterId) {
    const course = findCourse(courseId);
    const chapter = course?.meta.chapters.find((c) => c.id === chapterId);
    if (course && chapter) lesson = { href: `/learn/${course.meta.id}/${chapter.id}`, title: chapter.title };
  }
  return (
    <GridWorkbenchView
      key={JSON.stringify(q)}
      link={parseGridQuery((name) => one(q[name]))}
      handedOver={one(q.from) === "handoff"}
      lesson={lesson}
    />
  );
}
