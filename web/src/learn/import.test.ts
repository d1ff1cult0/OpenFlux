import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { Block } from "./model";

/**
 * Runs scripts/import-latex-course.mjs on a small original fixture course
 * (scripts/fixtures/latex-course) and checks the conversion. Skipped where
 * pandoc or pdflatex is not installed (the importer is a local tool).
 */

const has = (cmd: string) => {
  try {
    execFileSync("sh", ["-c", `command -v ${cmd}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
const available = has("pandoc") && has("pdflatex") && has("pdftocairo");
const WEB = path.join(__dirname, "../..");

describe.skipIf(!available)("LaTeX course importer", () => {
  let out: string;
  let blocks: Block[];
  let json: string;

  beforeAll(() => {
    out = fs.mkdtempSync(path.join(os.tmpdir(), "openflux-import-"));
    execFileSync("node", ["scripts/import-latex-course.mjs", "--source", "scripts/fixtures/latex-course", "--out", out], { cwd: WEB, stdio: "pipe" });
    json = fs.readFileSync(path.join(out, "fixture-course/chapters/test.json"), "utf8");
    blocks = JSON.parse(json).blocks;
  }, 120_000);

  it("refuses to write inside the repository", () => {
    expect(() => execFileSync("node", ["scripts/import-latex-course.mjs", "--source", "scripts/fixtures/latex-course", "--out", "tmp-private"], { cwd: WEB, stdio: "pipe" })).toThrow();
    expect(fs.existsSync(path.join(WEB, "tmp-private"))).toBe(false);
  });

  it("writes a private course with the front matter unnumbered and the disclaimer", () => {
    const course = JSON.parse(fs.readFileSync(path.join(out, "fixture-course/course.json"), "utf8"));
    expect(course.visibility).toBe("private");
    expect(course.chapters.map((c: { id: string; number: number | null }) => [c.id, c.number])).toEqual([
      ["howto", null],
      ["test", 1],
    ]);
    expect(course.notice).toMatch(/not an official KU Leuven publication/);
  });

  it("numbers sections and equations as LaTeX does and links references", () => {
    const headings = blocks.filter((b) => b.t === "heading");
    expect(headings.map((h) => h.t === "heading" && h.number)).toEqual(["1.1", "1.2", undefined]);
    const tags = [...json.matchAll(/\\\\tag\{([^}]*)\}/g)].map((m) => m[1]);
    expect(tags).toEqual(["1.1", "1.2", "1.3"]); // the \nonumber row gets none
    expect(json).toContain('"href":"/learn/fixture-course/test#eq-1-1"');
    expect(json).toContain('"href":"/learn/fixture-course/test#eq-1-2"'); // eq:third shares the align block
    expect(json).toContain('Sections "},{"t":"link","href":"/learn/fixture-course/test#sec:bases"');
    expect(json).toContain("s.t.");
    expect(json).toContain('"href":"/learn/fixture-course/test#fig:pic"');
  });

  it("converts units, drops comments and keeps provenance", () => {
    expect(json).toContain("300\\\\,000\\\\,\\\\mathrm{km}/\\\\mathrm{s}");
    expect(json).toContain("150\\\\,\\\\mathrm{kV}");
    expect(json).toContain("30^\\\\circ");
    expect(json).not.toContain("must disappear");
    expect(json).toContain('{"t":"note","c":[{"t":"text","v":"[deck 1, slides 2-3]"}]}');
  });

  it("turns boxes, figures and self-tests into blocks without losing text", () => {
    const callout = blocks.find((b) => b.t === "callout");
    expect(callout).toMatchObject({ kind: "keyidea", title: [{ t: "text", v: "Why " }, { t: "math", tex: "\\pi" }] });
    expect(blocks.find((b) => b.t === "example")).toMatchObject({ title: [{ t: "text", v: "A worked case" }] });
    const fig = blocks.find((b) => b.t === "figure");
    expect(fig).toMatchObject({ id: "fig:pic", number: "1.1", alt: "A line drawn with TikZ." });
    expect(fs.existsSync(path.join(out, "fixture-course/figures", (fig as { src: string }).src))).toBe(true);
    const quizzes = blocks.filter((b) => b.t === "quiz");
    expect(quizzes).toHaveLength(2);
    expect(JSON.stringify(quizzes[0])).toContain("a reference value.");
    expect(JSON.stringify(quizzes[0].t === "quiz" && quizzes[0].question)).not.toContain("Answer");
    expect(quizzes[1]).toMatchObject({ pastExam: true });
  });

  it("reports nothing unconverted for the fixture", () => {
    const report = fs.readFileSync(path.join(out, "fixture-course/import-report.md"), "utf8");
    expect(report).toMatch(/## Constructs the converter does not know[^\n]*\n\nNone\./);
    expect(report).toMatch(/## Maths KaTeX cannot typeset[^\n]*\n\nNone\./);
  });
});
