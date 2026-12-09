import fs from "node:fs";
import path from "node:path";
import { connection } from "next/server";
import { assetPath, findCourse } from "@/learn/store";

const TYPES: Record<string, string> = {
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

/** Figures of a course, from its `figures/` folder. Private courses' figures are served only where the course itself is. */
export async function GET(_req: Request, ctx: { params: Promise<{ course: string; path: string[] }> }) {
  await connection();
  const { course: id, path: rel } = await ctx.params;
  const course = findCourse(id);
  const file = course && assetPath(course, rel);
  const type = file && TYPES[path.extname(file).toLowerCase()];
  if (!course || !file || !type) return new Response("Not found", { status: 404 });
  const headers: Record<string, string> = {
    "Content-Type": type,
    "Cache-Control": course.meta.visibility === "private" ? "private, max-age=300" : "public, max-age=3600",
    // SVG figures are documents: no scripts, no external loads.
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
  };
  if (course.meta.visibility === "private") headers["X-Robots-Tag"] = "noindex, nofollow";
  return new Response(new Uint8Array(fs.readFileSync(file)), { headers });
}
