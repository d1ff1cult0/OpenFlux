import { ImageResponse } from "next/og";
import { listCourses } from "@/learn/store";

/** The preview of a shared link: what the lesson answers. */

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "Title and summary of the lesson";

type Params = { course: string; chapter: string };

const open = (id: string) => listCourses().find((c) => c.meta.id === id && c.meta.visibility === "public");

export function generateStaticParams(): Params[] {
  return listCourses()
    .filter((c) => c.meta.visibility === "public")
    .flatMap((c) => c.meta.chapters.map((x) => ({ course: c.meta.id, chapter: x.id })));
}

export default async function Preview({ params }: { params: Promise<Params> }) {
  const { course, chapter } = await params;
  const x = open(course)?.meta.chapters.find((c) => c.id === chapter);
  if (!x) return new Response("Lesson not found", { status: 404 });
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", padding: "64px 72px 56px", background: "#16202a", color: "#fff" }}>
        <div style={{ fontSize: 34, borderLeft: "8px solid #e8b100", paddingLeft: 16 }}>OpenFlux</div>
        <div style={{ fontSize: x.title.length > 50 ? 56 : 68, lineHeight: 1.15, marginTop: 64 }}>{x.title}</div>
        <div style={{ fontSize: 30, lineHeight: 1.4, color: "#c5cdd4", marginTop: "auto" }}>{x.summary}</div>
      </div>
    ),
    size,
  );
}
