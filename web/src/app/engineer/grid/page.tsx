import type { Metadata } from "next";
import { findCourse } from "@/learn/store";
import { pageMetadata } from "@/site";
import { GridWorkbenchView } from "@/views/GridWorkbench";

export const metadata: Metadata = pageMetadata("/engineer/grid");

const CASE_ID = /^[a-z0-9_]+$/i;

/**
 * Query parameters: `case` preselects a library case, `out=3,17` takes these
 * branches (1-based positions) out of service, `balance=1` balances its
 * generation, `from=handoff` opens the
 * network that a lesson or the converter left in this tab (engine/handoff.ts), and `lesson=<course>/<chapter>`
 * shows a link back to that lesson (resolved here, so only real lessons are linked).
 */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const initialCase = one(q.case);
  const out = one(q.out) ?? "";
  let lesson: { href: string; title: string } | undefined;
  const [courseId, chapterId] = (one(q.lesson) ?? "").split("/");
  if (courseId && chapterId) {
    const course = findCourse(courseId);
    const chapter = course?.meta.chapters.find((c) => c.id === chapterId);
    if (course && chapter) lesson = { href: `/learn/${course.meta.id}/${chapter.id}`, title: chapter.title };
  }
  return (
    <GridWorkbenchView
      key={`${initialCase ?? ""}|${out}|${one(q.balance) ?? ""}|${one(q.from) ?? ""}`}
      initialCase={initialCase && CASE_ID.test(initialCase) ? initialCase : undefined}
      outages={/^[1-9]\d{0,6}(,[1-9]\d{0,6}){0,9}$/.test(out) ? out.split(",").map(Number) : undefined}
      balance={one(q.balance) === "1"}
      handedOver={one(q.from) === "handoff"}
      lesson={lesson}
    />
  );
}
