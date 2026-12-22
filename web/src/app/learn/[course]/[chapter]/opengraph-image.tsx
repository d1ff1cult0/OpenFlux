import fs from "node:fs";
import path from "node:path";
import { ImageResponse } from "next/og";
import { listCourses } from "@/learn/store";

/** The preview of a shared link: what the lesson answers, over `figures/<chapter>-preview.jpg` (1200 x 630) if there is one. */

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
  const found = open(course);
  const x = found?.meta.chapters.find((c) => c.id === chapter);
  if (!found || !x) return new Response("Lesson not found", { status: 404 });
  const file = path.join(found.dir, "figures", `${x.id}-preview.jpg`);
  if (fs.existsSync(file)) {
    return new ImageResponse(
      (
        <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "flex-end", position: "relative" }}>
          <img src={`data:image/jpeg;base64,${fs.readFileSync(file).toString("base64")}`} width={size.width} height={size.height} alt="" style={{ position: "absolute", left: 0, top: 0 }} />
          <div style={{ display: "flex", flexDirection: "column", background: "#16202a", color: "#fff", padding: "28px 48px 32px" }}>
            <div style={{ fontSize: 44, lineHeight: 1.15 }}>{x.title}</div>
            <div style={{ fontSize: 26, color: "#c5cdd4", marginTop: 12 }}>OpenFlux · openflux.eu</div>
          </div>
        </div>
      ),
      size,
    );
  }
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
