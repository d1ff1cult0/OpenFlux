import { connection } from "next/server";
import { entries } from "@/search/entries";

/** What the search box of the site looks in. */
export async function GET() {
  // Courses can come from a folder that is only there when the site runs.
  await connection();
  return Response.json(await entries(), { headers: { "Cache-Control": "public, max-age=600", "X-Robots-Tag": "noindex" } });
}
