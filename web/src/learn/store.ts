/**
 * Loads courses from disk (server only).
 *
 * - Open courses: `content/learn/<course>/` in this repository (or
 *   OPENFLUX_CONTENT_DIR), Markdown chapters, `visibility: "public"`.
 * - Private courses: `$OPENFLUX_LEARN_PRIVATE_DIR/<course>/`, chapters as
 *   block JSON written by scripts/import-latex-course.mjs,
 *   `visibility: "private"`. Without the variable they do not exist for the
 *   application: not listed, not served (ADR-009).
 *
 * Parsed chapters are cached in memory and re-read when the file changes.
 */

import fs from "node:fs";
import path from "node:path";
import { markdownToBlocks } from "./markdown";
import { type Block, type Chapter, type CourseMeta, type Subject, plain, words } from "./model";

export function openDir(): string {
  return process.env.OPENFLUX_CONTENT_DIR || path.join(process.cwd(), "..", "content", "learn");
}

export function privateDir(): string | null {
  const d = process.env.OPENFLUX_LEARN_PRIVATE_DIR;
  return d && fs.existsSync(d) ? d : null;
}

interface Located {
  meta: CourseMeta;
  dir: string;
}

const ID = /^[a-z0-9][a-z0-9-]*$/;

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}

function scan(root: string, visibility: CourseMeta["visibility"]): Located[] {
  if (!fs.existsSync(root)) return [];
  const out: Located[] = [];
  for (const name of fs.readdirSync(root).sort()) {
    const file = path.join(root, name, "course.json");
    if (!ID.test(name) || !fs.existsSync(file)) continue;
    const meta = readJson<CourseMeta>(file);
    if (meta.format !== "openflux.course/v0") throw new Error(`${file}: unknown format ${meta.format}`);
    if (meta.id !== name) throw new Error(`${file}: id ${meta.id} does not match folder ${name}`);
    // The folder decides visibility: a course in the private folder is never public, and vice versa.
    if (meta.visibility !== visibility) throw new Error(`${file}: visibility ${meta.visibility} in the ${visibility} content folder`);
    out.push({ meta, dir: path.join(root, name) });
  }
  return out;
}

/** Every course the current deployment may serve. */
export function listCourses(): Located[] {
  const priv = privateDir();
  const all = [...scan(openDir(), "public"), ...(priv ? scan(priv, "private") : [])];
  return all.sort((a, b) => (a.meta.order ?? 0) - (b.meta.order ?? 0));
}

export function subjects(): Subject[] {
  const file = path.join(openDir(), "subjects.json");
  return fs.existsSync(file) ? readJson<{ subjects: Subject[] }>(file).subjects : [];
}

export function findCourse(id: string): Located | null {
  if (!ID.test(id)) return null;
  return listCourses().find((c) => c.meta.id === id) ?? null;
}

const cache = new Map<string, { mtime: number; blocks: Block[] }>();

function chapterBlocks(dir: string, id: string): Block[] {
  if (!ID.test(id)) throw new Error(`bad chapter id ${id}`);
  const md = path.join(dir, "chapters", `${id}.md`);
  const js = path.join(dir, "chapters", `${id}.json`);
  const file = fs.existsSync(md) ? md : js;
  const mtime = fs.statSync(file).mtimeMs;
  const hit = cache.get(file);
  if (hit && hit.mtime === mtime) return hit.blocks;
  const blocks = file === md ? markdownToBlocks(fs.readFileSync(md, "utf8"), path.relative(process.cwd(), md)) : readJson<{ blocks: Block[] }>(js).blocks;
  cache.set(file, { mtime, blocks });
  return blocks;
}

export function loadChapter(course: Located, chapterId: string): Chapter | null {
  const meta = course.meta.chapters.find((c) => c.id === chapterId);
  if (!meta) return null;
  const blocks = chapterBlocks(course.dir, chapterId);
  const sections = blocks.flatMap((b) => (b.t === "heading" && b.level <= 3 ? [{ id: b.id, title: plain(b.c), level: b.level, number: b.number, c: b.c }] : []));
  return { ...meta, blocks, sections, minutes: Math.max(1, Math.round(words(blocks) / 200)) };
}

/** Reading time per chapter, for course pages. */
export function chapterMinutes(course: Located): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of course.meta.chapters) {
    try {
      out[c.id] = Math.max(1, Math.round(words(chapterBlocks(course.dir, c.id)) / 200));
    } catch {
      // a missing chapter file shows without a reading time
    }
  }
  return out;
}

/**
 * Absolute path of a course asset (figure), or null when it is outside the
 * course's `figures/` folder or does not exist.
 */
export function assetPath(course: Located, rel: string[]): string | null {
  if (rel.some((p) => p === ".." || p.startsWith(".") || p.includes("\\"))) return null;
  const base = path.join(course.dir, "figures");
  const file = path.resolve(base, ...rel);
  if (!file.startsWith(base + path.sep) || !fs.existsSync(file)) return null;
  return file;
}
