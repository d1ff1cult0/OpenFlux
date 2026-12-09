/**
 * Learning content model, `openflux.course/v0` (ARCHITECTURE.md, ADR-009).
 *
 * Hierarchy: subject > course > chapter > section (a heading inside a
 * chapter) > blocks. A chapter is a list of typed blocks; nothing in the model
 * refers to React or to a page. Open courses are written in Markdown
 * (learn/markdown.ts converts them); private courses are converted from LaTeX
 * into the same blocks (scripts/import-latex-course.mjs). The JSON shape is
 * part of the content format: change it only with a version bump.
 */

export type Inline =
  | { t: "text"; v: string }
  | { t: "em"; c: Inline[] }
  | { t: "strong"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "math"; tex: string }
  | { t: "link"; href: string; c: Inline[] }
  | { t: "sup"; c: Inline[] }
  | { t: "sub"; c: Inline[] }
  | { t: "break" };

/** Callout kinds. `keyidea`..`pending` follow the boxes of the LaTeX course template. */
export type CalloutKind = "note" | "keyidea" | "examfocus" | "lecture" | "numbers" | "jfyi" | "pending" | "warning";

export interface QuizChoice {
  c: Inline[];
  correct: boolean;
}

export type Block =
  | { t: "heading"; level: 2 | 3 | 4; id: string; c: Inline[] }
  | { t: "para"; c: Inline[] }
  | { t: "math"; tex: string }
  | { t: "list"; ordered: boolean; start?: number; items: Block[][] }
  | { t: "deflist"; items: { term: Inline[]; def: Block[] }[] }
  | { t: "callout"; kind: CalloutKind; title?: Inline[]; c: Block[] }
  | { t: "example"; title?: Inline[]; c: Block[]; solution?: Block[] }
  /** A self-test question: either multiple choice, or open with a model answer (or a pointer to the section that answers it). */
  | { t: "quiz"; question: Block[]; choices?: QuizChoice[]; answer?: Block[]; pastExam?: boolean }
  | { t: "figure"; id?: string; src: string; alt: string; caption?: Inline[]; width?: number }
  | { t: "table"; caption?: Inline[]; align?: ("l" | "c" | "r" | null)[]; head: Inline[][]; rows: Inline[][][] }
  /** An interactive component from the registry (learn/interactive), with JSON parameters. */
  | { t: "interactive"; component: string; props: Record<string, string | number | boolean>; caption?: Inline[] }
  /** A route into an engineering tool, e.g. the grid workbench with a case loaded. */
  | { t: "tool"; href: string; label: string; c: Inline[] }
  | { t: "code"; lang?: string; v: string }
  | { t: "quote"; c: Block[] }
  /**
   * Source that could not be converted. It is shown as such, never dropped,
   * so a reader can tell that something is missing (ADR-009).
   */
  | { t: "unconverted"; format: string; source: string; note: string };

export interface Licence {
  id: string;
  name: string;
  url?: string;
}

export interface ChapterMeta {
  id: string;
  number: number;
  title: string;
  summary?: string;
  status?: "complete" | "in-progress";
  /** Estimated reading time in minutes, computed when the chapter is loaded. */
  minutes?: number;
}

export interface CourseMeta {
  format: "openflux.course/v0";
  id: string;
  title: string;
  subject: string;
  summary: string;
  level?: string;
  authors: string[];
  licence: Licence;
  /** `private` courses are served only when OPENFLUX_LEARN_PRIVATE_DIR is set (ADR-009). */
  visibility: "public" | "private";
  /** Shown on every page of the course: provenance, disclaimers. */
  notice?: string;
  /** Tools and courses this course relates to, shown on the course page. */
  related?: { href: string; label: string }[];
  updated?: string;
  chapters: ChapterMeta[];
}

export interface Subject {
  id: string;
  title: string;
  summary: string;
}

export interface Chapter extends ChapterMeta {
  blocks: Block[];
  sections: { id: string; title: string; level: number }[];
}

/** Plain text of inline content (for ids, alt text, search). */
export function plain(c: Inline[] | undefined): string {
  if (!c) return "";
  return c
    .map((x) => {
      switch (x.t) {
        case "text":
        case "code":
          return x.v;
        case "math":
          return x.tex;
        case "break":
          return " ";
        default:
          return plain(x.c);
      }
    })
    .join("");
}

/** URL fragment for a heading: lowercase ASCII words joined by hyphens. */
export function slug(s: string): string {
  return (
    s
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "section"
  );
}

/** Word count of a block tree, for reading-time estimates. */
export function words(blocks: Block[]): number {
  let n = 0;
  const count = (s: string) => (n += s.split(/\s+/).filter(Boolean).length);
  const walk = (b: Block) => {
    switch (b.t) {
      case "heading":
      case "para":
        count(plain(b.c));
        break;
      case "list":
        b.items.forEach((it) => it.forEach(walk));
        break;
      case "deflist":
        b.items.forEach((it) => {
          count(plain(it.term));
          it.def.forEach(walk);
        });
        break;
      case "callout":
      case "quote":
        b.c.forEach(walk);
        break;
      case "example":
        b.c.forEach(walk);
        b.solution?.forEach(walk);
        break;
      case "quiz":
        b.question.forEach(walk);
        b.answer?.forEach(walk);
        break;
      case "math":
        n += 8;
        break;
      default:
        break;
    }
  };
  blocks.forEach(walk);
  return n;
}
