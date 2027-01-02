import fs from "node:fs";
import path from "node:path";
import katex from "katex";
import { describe, expect, it } from "vitest";
import { INTERACTIVE_NAMES } from "./interactive/names";
import { type Block, type Inline, partsOf } from "./model";
import { TOPICS } from "./practiceTopics";
import { assetPath, listCourses, loadChapter, openDir, subjects } from "./store";

/**
 * Checks every course shipped in content/learn: chapters parse, every formula
 * compiles in KaTeX's strict mode, referenced components, figures, cases and
 * lessons exist, and nothing contains an em-dash (CI rejects them).
 */

/** U+2014, built from its code point so this file does not contain the character itself. */
const EM_DASH = String.fromCodePoint(0x2014);

/** Case ids of the library: `npm run build:cases` writes one network per validation corpus case and per case of `web/library`. */
const read = (file: string) => JSON.parse(fs.readFileSync(path.resolve(file), "utf8"));
const LIBRARY: { id: string }[] = [...read("../validation/corpus.json").cases, ...read("library/cases.json")];
const CASES = new Set(LIBRARY.map((c) => c.id));
const ROUTES = fs
  .readdirSync(path.resolve("src/app"), { recursive: true, encoding: "utf8" })
  .filter((f) => /^[\w/-]+\/page\.tsx$/.test(f))
  .map((f) => `/${path.dirname(f)}`);

function walk(blocks: Block[], onBlock: (b: Block) => void, onInline: (i: Inline) => void) {
  const inl = (c: Inline[] | undefined) =>
    c?.forEach((i) => {
      onInline(i);
      if ("c" in i) inl(i.c);
    });
  for (const b of blocks) {
    onBlock(b);
    switch (b.t) {
      case "heading":
      case "para":
        inl(b.c);
        break;
      case "list":
        b.items.forEach((it) => walk(it, onBlock, onInline));
        break;
      case "callout":
        inl(b.title);
        walk(b.c, onBlock, onInline);
        break;
      case "quote":
        walk(b.c, onBlock, onInline);
        break;
      case "example":
        inl(b.title);
        walk(b.c, onBlock, onInline);
        walk(b.solution ?? [], onBlock, onInline);
        break;
      case "quiz":
        walk(b.question, onBlock, onInline);
        b.choices?.forEach((c) => inl(c.c));
        walk(b.answer ?? [], onBlock, onInline);
        break;
      case "table":
        b.head.forEach(inl);
        b.rows.forEach((r) => r.forEach(inl));
        break;
      case "figure":
        inl(b.caption);
        break;
      case "interactive":
        inl(b.caption);
        break;
      default:
        break;
    }
  }
}

describe("shipped learning content", () => {
  const courses = listCourses().filter((c) => c.meta.visibility === "public");

  it("has at least one public course, in a known subject", () => {
    expect(courses.length).toBeGreaterThan(0);
    const ids = new Set(subjects().map((s) => s.id));
    for (const c of courses) expect(ids.has(c.meta.subject), `${c.meta.id}: subject ${c.meta.subject}`).toBe(true);
  });

  it("has the files in examples/matlab as the code of the MATLAB guide", () => {
    const folder = path.resolve("../examples/matlab");
    const text = fs.readFileSync(path.join(folder, "../../content/learn/guides/chapters/newton-raphson-matlab.md"), "utf8");
    const blocks = [...text.matchAll(/```matlab\n([\s\S]*?)```/g)].map((m) => m[1]);
    const example = fs.readFileSync(path.join(folder, "example.m"), "utf8");
    const functions = blocks.filter((b) => b.startsWith("function"));
    expect(functions).toHaveLength(fs.readdirSync(folder).filter((f) => f.endsWith(".m")).length - 1);
    for (const b of functions) expect(fs.readFileSync(path.join(folder, `${/(\w+)\(/.exec(b)![1]}.m`), "utf8")).toBe(b);
    for (const b of blocks.filter((x) => !functions.includes(x))) expect(example).toContain(b);
  });

  for (const course of courses) {
    describe(course.meta.id, () => {
      it("has an open licence and unique, numbered chapters", () => {
        expect(course.meta.licence.id).toBe("CC-BY-4.0");
        const ids = course.meta.chapters.map((c) => c.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(course.meta.chapters.map((c) => c.number)).toEqual(course.meta.chapters.map((_, i) => i + 1));
      });

      it("keeps the chapters of a part together", () => {
        const titles = partsOf(course.meta.chapters).map((p) => p.title);
        expect(new Set(titles).size).toBe(titles.length);
      });

      it("has the notebooks that its chapters name", () => {
        const missing = course.meta.chapters.flatMap((c) => (c.notebook && !fs.existsSync(path.resolve("..", c.notebook)) ? [c.notebook] : []));
        expect(missing).toEqual([]);
      });

      for (const meta of course.meta.chapters) {
        it(`chapter ${meta.id} parses, and everything it refers to exists`, () => {
          const ch = loadChapter(course, meta.id)!;
          expect(ch.blocks.length).toBeGreaterThan(5);
          const problems: string[] = [];
          const tex = (s: string, display: boolean) => {
            try {
              katex.renderToString(s, { displayMode: display, throwOnError: true, strict: "error" });
            } catch (e) {
              problems.push(`formula ${s}: ${(e as Error).message}`);
            }
          };
          const link = (href: string) => {
            if (/^https?:\/\//.test(href) || href.startsWith("#")) return;
            const [p, query] = href.split("?");
            const pathOnly = p.split("#")[0];
            const m = pathOnly.match(/^\/learn\/([^/]+)\/([^/]+)$/);
            if (m?.[1] === "practice") {
              if (!TOPICS.some((t) => t.id === m[2])) problems.push(`link to missing problems ${href}`);
            } else if (m) {
              const target = listCourses().find((c) => c.meta.id === m[1]);
              if (!target?.meta.chapters.some((c) => c.id === m[2])) problems.push(`link to missing lesson ${href}`);
            } else if (!ROUTES.includes(pathOnly)) problems.push(`link to unknown route ${href}`);
            const cs = new URLSearchParams(query ?? "").get("case");
            if (cs && !CASES.has(cs)) problems.push(`link to missing case ${cs}`);
          };
          walk(
            ch.blocks,
            (b) => {
              if (b.t === "math") tex(b.tex, true);
              if (b.t === "interactive") {
                if (!(INTERACTIVE_NAMES as readonly string[]).includes(b.component)) problems.push(`unknown component ${b.component}`);
                if (typeof b.props.case === "string" && !CASES.has(b.props.case)) problems.push(`missing case ${b.props.case}`);
              }
              if (b.t === "figure" && !/^https?:/.test(b.src) && !assetPath(course, b.src.split("/"))) problems.push(`missing figure ${b.src}`);
              if (b.t === "tool") link(b.href);
            },
            (i) => {
              if (i.t === "math") tex(i.tex, false);
              if (i.t === "link") link(i.href);
            },
          );
          expect(problems).toEqual([]);
        });
      }
    });
  }

  it("has no code block that is empty or waits for its output", () => {
    const chapters = path.resolve("../content/learn/guides/chapters");
    for (const file of fs.readdirSync(chapters)) {
      const text = fs.readFileSync(path.join(chapters, file), "utf8");
      // Openers and closers alternate, so every second fence closes a block.
      const blocks = text.split(/^```.*$/m).filter((_, i) => i % 2 === 1);
      for (const block of blocks) expect(block.trim(), file).not.toMatch(/^(@\d+)?$/);
    }
  });

  it("contains no em-dash in any content file", () => {
    const bad: string[] = [];
    const scan = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) scan(f);
        else if (/\.(md|json|svg)$/.test(e.name) && fs.readFileSync(f, "utf8").includes(EM_DASH)) bad.push(f);
      }
    };
    scan(openDir());
    expect(bad).toEqual([]);
  });
});
