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
  /** Provenance or an aside in small type, e.g. "[deck 2, slides 27-28]" in imported notes. */
  | { t: "note"; c: Inline[] }
  /** Reference to footnote n of the chapter (see the `footnotes` block). */
  | { t: "fnref"; n: number }
  | { t: "break" };

/** Callout kinds. `keyidea`..`pending` follow the boxes of the LaTeX course template. */
export type CalloutKind = "note" | "keyidea" | "examfocus" | "lecture" | "numbers" | "jfyi" | "pending" | "warning";

export interface QuizChoice {
  c: Inline[];
  correct: boolean;
}

export type Block =
  /** `number` is the section number shown before the title, e.g. "2.3" (imported books). */
  | { t: "heading"; level: 2 | 3 | 4; id: string; c: Inline[]; number?: string }
  | { t: "para"; c: Inline[] }
  /** Display maths; equation numbers are part of the TeX as \tag{...}. */
  | { t: "math"; tex: string; id?: string }
  | { t: "list"; ordered: boolean; start?: number; items: Block[][] }
  | { t: "deflist"; items: { term: Inline[]; def: Block[] }[] }
  | { t: "callout"; kind: CalloutKind; title?: Inline[]; c: Block[] }
  | { t: "example"; title?: Inline[]; c: Block[]; solution?: Block[] }
  /** A self-test question: either multiple choice, or open with a model answer (or a pointer to the section that answers it). */
  | { t: "quiz"; question: Block[]; choices?: QuizChoice[]; answer?: Block[]; pastExam?: boolean }
  /** `width` is a fraction of the text column; `extra` holds further panels shown beside the first. */
  | { t: "figure"; id?: string; number?: string; src: string; alt: string; caption?: Inline[]; width?: number; extra?: { src: string; width?: number }[] }
  | { t: "table"; id?: string; number?: string; caption?: Inline[]; align?: ("l" | "c" | "r" | null)[]; head: Inline[][]; rows: Inline[][][] }
  /** The chapter's footnotes, referred to by `fnref` inlines. */
  | { t: "footnotes"; items: { n: number; c: Block[] }[] }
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
  /** null for an unnumbered chapter such as a preface. */
  number: number | null;
  title: string;
  summary?: string;
  /** Heading above this chapter and those after it with the same part, in lists of chapters. */
  part?: string;
  status?: "complete" | "in-progress";
  /** Path in the repository of a notebook with the same content; opened in Google Colab. */
  notebook?: string;
  /** Estimated reading time in minutes, computed when the chapter is loaded. */
  minutes?: number;
}

/** The chapters in their order, divided where the part changes. */
export function partsOf(chapters: ChapterMeta[]): { title?: string; chapters: ChapterMeta[] }[] {
  const parts: { title?: string; chapters: ChapterMeta[] }[] = [];
  for (const c of chapters) {
    const last = parts.at(-1);
    if (last && last.title === c.part) last.chapters.push(c);
    else parts.push({ title: c.part, chapters: [c] });
  }
  return parts;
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
  /** Lower comes first in the list of courses; 0 if absent, then by id. */
  order?: number;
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
  /** Headings for the contents: `c` keeps formatting and maths of the title. */
  sections: { id: string; title: string; level: number; number?: string; c: Inline[] }[];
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
        case "fnref":
          return "";
        default:
          return plain(x.c);
      }
    })
    .join("");
}

const SPOKEN: Record<string, string> = {
  alpha: "alpha", beta: "beta", gamma: "gamma", delta: "delta", theta: "theta", lambda: "lambda", mu: "mu", pi: "pi", rho: "rho", sigma: "sigma",
  tau: "tau", phi: "phi", varphi: "phi", omega: "omega", Omega: "ohm", Delta: "delta", infty: "infinity", cdot: "times", times: "times",
  approx: "approximately", leq: "at most", geq: "at least", circ: "degrees", sqrt: "square root of",
};

/**
 * Readable text of inline content for an accessible name: maths reduced to
 * words and symbols (\frac{a}{b} as a/b, \Omega as ohm), markup removed.
 */
export function spoken(c: Inline[] | undefined): string {
  return (c ?? [])
    .map((x) => {
      if (x.t !== "math") return x.t === "text" || x.t === "code" ? x.v : "c" in x ? spoken(x.c) : "";
      return x.tex
        .replace(/\\(?:d|t)?frac\{([^{}]*)\}\{([^{}]*)\}/g, "$1/$2")
        .replace(/\\(?:text|mathrm|mathit|operatorname)\{([^{}]*)\}/g, "$1")
        .replace(/\\([a-zA-Z]+)/g, (_, n: string) => (SPOKEN[n] ? ` ${SPOKEN[n]} ` : ""))
        .replace(/\\[,;:! ]/g, " ")
        .replace(/[{}^_]/g, "");
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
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
      case "footnotes":
        b.items.forEach((it) => it.c.forEach(walk));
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

/** The address of a part on the page of its course. */
export const anchor = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
