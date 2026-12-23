import fs from "node:fs";
import path from "node:path";

/** A published report in public/reports, or null without one. */
export function report<T>(name: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(process.cwd(), "public", "reports", name), "utf8")) as T;
  } catch {
    return null;
  }
}
