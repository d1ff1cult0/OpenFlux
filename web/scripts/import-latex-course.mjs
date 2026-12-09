#!/usr/bin/env node
/**
 * Imports a LaTeX course book (the Cursus template: main.tex, preamble.tex,
 * chapters/*.tex, figures/, meta.json) into an `openflux.course/v0` course
 * with visibility "private", written OUTSIDE this repository (ADR-009).
 *
 *   node scripts/import-latex-course.mjs --source <course dir> [--out <dir>] [--id <course id>]
 *     [--subject <subject id>] [--institution <name, default "KU Leuven">]
 *
 * --out defaults to $OPENFLUX_LEARN_PRIVATE_DIR. The script refuses to write
 * inside the repository: course notes derived from university material are
 * never committed. The output is served only by a deployment that sets
 * OPENFLUX_LEARN_PRIVATE_DIR to that folder.
 *
 * What is converted, and how:
 * - the book as main.tex builds it: the front matter and every \include'd
 *   chapter, with the chapter numbers set by \setcounter;
 * - text, lists, tables, footnotes and maths through pandoc; maths stays TeX
 *   and is typeset by KaTeX, with equation numbers kept as \tag{...};
 * - section, equation, figure and table numbers are computed as LaTeX would,
 *   and \cref, \Cref, \eqref and \seesec become links with the same text;
 * - the course boxes (keyidea, examfocus, example, lecture, numbers, jfyi,
 *   pending) become callouts and worked examples with their titles;
 * - self-test lists become self-test questions; an "(Answer: ...)" and the
 *   \seesec pointer move behind a "Show the answer" control, \pastexam marks
 *   the question as a past exam question; nothing is reworded;
 * - \slideref provenance tags stay, as small notes;
 * - siunitx quantities become KaTeX maths with the same number formatting;
 * - TikZ pictures are compiled with the course preamble (pdflatex, preview)
 *   and converted to SVG, PDF figures to SVG (pdftocairo), bitmaps copied.
 *
 * Nothing is dropped silently: every construct the converter does not know
 * is listed in import-report.md next to the course, with its location, and
 * maths that KaTeX cannot typeset is listed there too (and shown as source).
 *
 * Requires pandoc 3, pdflatex and pdftocairo on PATH.
 */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import katex from "katex";

// ───────────── arguments and safety ─────────────

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(" ")
    .split(/\s+--/)
    .filter(Boolean)
    .map((a) => a.replace(/^--/, "").split(/\s+/))
    .map(([k, ...v]) => [k, v.join(" ")]),
);
const SOURCE = args.source && path.resolve(args.source);
const OUT_ROOT = path.resolve(args.out || process.env.OPENFLUX_LEARN_PRIVATE_DIR || "");
if (!SOURCE || !fs.existsSync(path.join(SOURCE, "main.tex"))) die("--source must be a course folder with main.tex");
if (!args.out && !process.env.OPENFLUX_LEARN_PRIVATE_DIR) die("give --out or set OPENFLUX_LEARN_PRIVATE_DIR");
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const rel = path.relative(REPO, OUT_ROOT);
if (!rel.startsWith("..") && !path.isAbsolute(rel)) die(`refusing to write inside the repository (${OUT_ROOT}): private course material is never committed`);

const meta = JSON.parse(fs.readFileSync(path.join(SOURCE, "meta.json"), "utf8"));
const COURSE_ID = args.id || meta.slug;
const INSTITUTION = args.institution || "KU Leuven";
if (!/^[a-z0-9][a-z0-9-]*$/.test(COURSE_ID)) die(`bad course id ${COURSE_ID}`);
const OUT = path.join(OUT_ROOT, COURSE_ID);
const FIG_OUT = path.join(OUT, "figures");
fs.mkdirSync(path.join(OUT, "chapters"), { recursive: true });
fs.mkdirSync(FIG_OUT, { recursive: true });

const report = { unknown: [], math: [], figures: [], notes: [] };
const note = (list, where, msg) => report[list].push({ where, msg });

function die(msg) {
  console.error(`import-latex-course: ${msg}`);
  process.exit(1);
}

// ───────────── TeX helpers ─────────────

function stripComments(tex) {
  return tex
    .split("\n")
    .map((line) => {
      for (let i = 0; i < line.length; i++) {
        if (line[i] === "%") {
          let bs = 0;
          for (let j = i - 1; j >= 0 && line[j] === "\\"; j--) bs++;
          if (bs % 2 === 0) return line.slice(0, i);
        }
      }
      return line;
    })
    .join("\n");
}

/** Index just past the group that opens at `i` (`{` or `[` or `(`), honouring nesting and escapes. */
function groupEnd(s, i) {
  const open = s[i];
  const close = { "{": "}", "[": "]", "(": ")" }[open];
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === "\\") {
      j++;
      continue;
    }
    if (s[j] === open) depth++;
    else if (s[j] === close && --depth === 0) return j + 1;
  }
  return -1;
}

/** Reads `\cmd{a}{b}`: returns the arguments and the end index, starting right after the command name. */
function readArgs(s, i, n, optional = false) {
  const out = [];
  let opt = null;
  while (s[i] === " ") i++;
  if (optional && s[i] === "[") {
    const e = groupEnd(s, i);
    opt = s.slice(i + 1, e - 1);
    i = e;
  }
  for (let k = 0; k < n; k++) {
    while (s[i] === " " || s[i] === "\n") i++;
    if (s[i] !== "{") return null;
    const e = groupEnd(s, i);
    out.push(s.slice(i + 1, e - 1));
    i = e;
  }
  return { args: out, opt, end: i };
}

/** Replaces every `\name` with fn(args, opt) (n mandatory arguments). */
function replaceCmd(s, name, n, fn, optional = false) {
  const re = new RegExp(`\\\\${name}(?![a-zA-Z])`, "g");
  let out = "";
  let last = 0;
  let m;
  while ((m = re.exec(s))) {
    const r = readArgs(s, m.index + m[0].length, n, optional);
    if (!r) continue;
    out += s.slice(last, m.index) + fn(r.args, r.opt);
    last = r.end;
    re.lastIndex = r.end;
  }
  return out + s.slice(last);
}

/** Finds `\begin{env}...\end{env}` blocks (with nesting of the same env). */
function findEnvs(s, env) {
  const out = [];
  const open = `\\begin{${env}}`;
  const close = `\\end{${env}}`;
  let i = 0;
  while ((i = s.indexOf(open, i)) !== -1) {
    let depth = 0;
    let j = i;
    for (;;) {
      const o = s.indexOf(open, j);
      const c = s.indexOf(close, j);
      if (c === -1) die(`unterminated ${env}`);
      if (o !== -1 && o < c) {
        depth++;
        j = o + open.length;
      } else {
        depth--;
        j = c + close.length;
        if (depth === 0) break;
      }
    }
    out.push({ start: i, end: j, body: s.slice(i + open.length, j - close.length) });
    i = j;
  }
  return out;
}

function replaceEnvs(s, env, fn) {
  const found = findEnvs(s, env);
  let out = "";
  let last = 0;
  for (const f of found) {
    out += s.slice(last, f.start) + fn(f.body, f);
    last = f.end;
  }
  return out + s.slice(last);
}

/** Splits at top-level occurrences of `sep` (not inside braces or nested environments). */
function splitTop(s, sep) {
  const parts = [];
  let depth = 0;
  let env = 0;
  let last = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.startsWith("\\begin{", i)) env++;
    else if (s.startsWith("\\end{", i)) env--;
    if (s[i] === "\\" && s[i + 1] !== "\\" && !s.startsWith(sep, i)) {
      i++;
      continue;
    }
    if (s[i] === "{") depth++;
    else if (s[i] === "}") depth--;
    else if (depth === 0 && env === 0 && s.startsWith(sep, i)) {
      parts.push(s.slice(last, i));
      i += sep.length - 1;
      last = i + 1;
    }
  }
  parts.push(s.slice(last));
  return parts;
}

// ───────────── siunitx to KaTeX ─────────────

const PREFIX = { yocto: "y", zepto: "z", atto: "a", femto: "f", pico: "p", nano: "n", micro: "\\mu ", milli: "m", centi: "c", deci: "d", deca: "da", hecto: "h", kilo: "k", mega: "M", giga: "G", tera: "T", peta: "P", exa: "E" };
const UNIT = {
  metre: "m", meter: "m", gram: "g", kilogram: "kg", second: "s", ampere: "A", kelvin: "K", mole: "mol", candela: "cd",
  volt: "V", ohm: "\\Omega", siemens: "S", watt: "W", joule: "J", hertz: "Hz", henry: "H", farad: "F", coulomb: "C", tesla: "T", weber: "Wb",
  newton: "N", pascal: "Pa", radian: "rad", steradian: "sr", hour: "h", minute: "min", day: "d", litre: "L", liter: "L", bar: "bar",
  electronvolt: "eV", decibel: "dB", degreeCelsius: "{}^\\circ\\mathrm{C}", celsius: "{}^\\circ\\mathrm{C}", tonne: "t", becquerel: "Bq", gray: "Gy", sievert: "Sv",
  percent: "\\%", degree: "{}^\\circ", arcminute: "'", arcsecond: "''", year: "y",
  // abbreviations predefined by siunitx
  km: "km", cm: "cm", mm: "mm", um: "\\mu m", nm: "nm", kg: "kg", mg: "mg", ms: "ms", us: "\\mu s", ns: "ns",
  kV: "kV", mV: "mV", kA: "kA", mA: "mA", kW: "kW", mW: "mW", kHz: "kHz", MHz: "MHz", GHz: "GHz", kJ: "kJ", MJ: "MJ", GJ: "GJ", kWh: "kWh",
};
/** Units declared in the preamble with \DeclareSIUnit, read at start-up. */
const DECLARED = {};

function unitTex(u, where) {
  let s = u.trim();
  const parts = [];
  let per = false;
  let pending = "";
  let pendingPower = "";
  const re = /\\([a-zA-Z]+)(\{([^}]*)\})?|([^\\\s]+)/g;
  let m;
  let pieces = [];
  const flush = () => {
    if (pieces.length) {
      parts.push({ tex: pieces.join(""), per });
      pieces = [];
      per = false;
    }
  };
  while ((m = re.exec(s))) {
    const [, name, , arg, literal] = m;
    if (literal) {
      flush();
      parts.push({ tex: `\\text{${literal}}`, per: false });
      continue;
    }
    if (name === "per") {
      flush();
      per = true;
    } else if (PREFIX[name] !== undefined) pending += PREFIX[name];
    else if (UNIT[name] !== undefined || DECLARED[name] !== undefined) {
      const base = DECLARED[name] !== undefined ? DECLARED[name] : UNIT[name];
      pieces.push(pending + base + pendingPower);
      pending = "";
      pendingPower = "";
      flush();
    } else if (name === "square" || name === "cubic") pendingPower = name === "square" ? "^2" : "^3";
    else if (name === "squared") parts[parts.length - 1].tex += "^2";
    else if (name === "cubed") parts[parts.length - 1].tex += "^3";
    else if (name === "tothe") parts[parts.length - 1].tex += `^{${arg}}`;
    else if (name === "text") parts.push({ tex: `\\text{${arg}}`, per: false });
    else {
      note("unknown", where, `siunitx unit \\${name} not known; kept as text`);
      parts.push({ tex: `\\text{${name}}`, per: false });
    }
  }
  flush();
  // per-mode=symbol: a/b, with every \per unit after a slash
  return parts
    .map((p, i) => (p.per ? `/\\mathrm{${p.tex}}` : `${i ? "\\," : ""}\\mathrm{${p.tex}}`))
    .join("")
    .replace(/\\mathrm\{\\text\{([^}]*)\}\}/g, "\\text{$1}");
}

/** siunitx number formatting: thin-space digit groups from 5 digits, e and E as \times 10^{n}. */
function numTex(n) {
  const s = n.trim().replace(/\s+/g, "");
  const m = s.match(/^([-+]?)(\d*)(?:[.,](\d+))?(?:[eE]([-+]?\d+))?$/);
  if (!m) return s;
  const [, sign, int, frac, exp] = m;
  const group = (d) => (d.length >= 5 ? d.replace(/\B(?=(\d{3})+(?!\d))/g, "\\,") : d);
  let out = `${sign === "-" ? "-" : ""}${group(int || "0")}${frac ? "." + (frac.length >= 5 ? frac.replace(/(\d{3})(?=\d)/g, "$1\\,") : frac) : ""}`;
  if (exp) out = `${int || frac ? out + "\\times " : ""}10^{${Number(exp)}}`;
  return out;
}

function siunitx(tex, where) {
  tex = replaceCmd(tex, "SI", 2, ([n, u]) => `\\ensuremath{${numTex(n)}\\,${unitTex(u, where)}}`, true);
  tex = replaceCmd(tex, "si", 1, ([u]) => `\\ensuremath{${unitTex(u, where)}}`, true);
  tex = replaceCmd(tex, "num", 1, ([n]) => `\\ensuremath{${numTex(n)}}`, true);
  tex = replaceCmd(tex, "ang", 1, ([a]) => `\\ensuremath{${numTex(a)}^\\circ}`, true);
  for (const c of ["SIrange", "SIlist", "numrange", "numlist", "qty", "unit"]) if (tex.includes(`\\${c}{`)) note("unknown", where, `siunitx \\${c} not converted`);
  return tex;
}

// ───────────── book structure ─────────────

const main = stripComments(fs.readFileSync(path.join(SOURCE, "main.tex"), "utf8"));
const preambleRaw = fs.readFileSync(path.join(SOURCE, "preamble.tex"), "utf8");
const preamble = stripComments(preambleRaw);

const courseMacros = {};
for (const m of main.matchAll(/\\newcommand\{\\([a-zA-Z]+)\}\{((?:[^{}]|\{[^{}]*\})*)\}/g)) courseMacros[m[1]] = m[2];
for (const m of preamble.matchAll(/\\DeclareSIUnit\\([a-zA-Z]+)\{((?:[^{}]|\{[^{}]*\})*)\}/g)) {
  const def = m[2];
  // a declared unit is either literal text (MVA) or built from siunitx units (\mega\watt)
  DECLARED[m[1]] = def.includes("\\") ? unitTex(def, "preamble").replace(/^\\mathrm\{|\}$/g, "") : def;
  if (def.includes("texteuro")) DECLARED[m[1]] = "\\text{€}";
}

/** Macros pandoc should expand (single-line \newcommand definitions without TikZ). */
const pandocMacros = [...preamble.matchAll(/^\\newcommand\{\\([a-zA-Z]+)\}(\[\d\])?\{.*\}\s*$/gm)]
  .map((m) => m[0])
  .filter((d) => !/\\(shade|draw|fill|textcolor|sffamily)/.test(d) && !/\\(pastexam|seesec|slideref)\b/.test(d))
  .map((d) => d.replace(/\\prescript\{#1\}\{#2\}\{([^}]*)\}/, "{}^{#1}_{#2}$1"))
  // pandoc drops \text{} in running text: a macro that needs maths mode gets \ensuremath (stripped again inside maths)
  .map((d) => d.replace(/^(\\newcommand\{\\[a-zA-Z]+\}(?:\[\d\])?)\{(?!\\ensuremath)(.*\\text\{.*)\}\s*$/, "$1{\\ensuremath{$2}}"))
  .join("\n");

/** Commands defined by those macros: pandoc expands them, so the audit does not report them. */
const PANDOC_MACRO_NAMES = new Set([...pandocMacros.matchAll(/^\\newcommand\{\\([a-zA-Z]+)\}/gm)].map((m) => m[1]));

const chapters = [];
{
  const fm = main.match(/\\frontmatter([\s\S]*?)\\mainmatter/);
  for (const m of (fm?.[1] ?? "").matchAll(/\\input\{([^}]+)\}/g)) chapters.push({ file: m[1], number: null });
  const mm = main.slice(main.indexOf("\\mainmatter"));
  let counter = 0;
  for (const m of mm.matchAll(/\\setcounter\{chapter\}\{(-?\d+)\}|\\include\{([^}]+)\}/g)) {
    if (m[1] !== undefined) counter = Number(m[1]);
    else chapters.push({ file: m[2], number: ++counter });
  }
}
for (const ch of chapters) {
  ch.path = path.join(SOURCE, ch.file.endsWith(".tex") ? ch.file : `${ch.file}.tex`);
  ch.name = path.basename(ch.file);
  ch.id = ch.name.replace(/^ch\d+_/, "").replace(/_/g, "-").toLowerCase();
  let tex = stripComments(fs.readFileSync(ch.path, "utf8"));
  for (const [k, v] of Object.entries(courseMacros)) tex = tex.replace(new RegExp(`\\\\${k}(?![a-zA-Z])(\\{\\})?`, "g"), v);
  ch.tex = tex;
  const t = tex.match(/\\chapter\*?\{((?:[^{}]|\{[^{}]*\})*)\}/);
  ch.title = t ? t[1].replace(/\\[a-zA-Z]+\{([^}]*)\}/g, "$1").replace(/[{}]/g, "") : ch.name;
  ch.status = meta.chapters?.find((c) => c.number === ch.number)?.status;
}

// ───────────── numbering pass: labels to numbers, as LaTeX numbers them ─────────────

const MATH_NUMBERED = ["equation", "align", "gather", "multline"];
const labels = {}; // label -> { kind, number, chapter, anchor }
const tagAnchor = {}; // "2.3" -> anchor of the block that shows it (filled after conversion)

function numberChapter(ch) {
  const C = ch.number;
  let sec = 0;
  let sub = 0;
  let subsub = 0;
  let eq = 0;
  let fig = 0;
  let tab = 0;
  let current = ch.number === null ? null : { kind: "chapter", number: String(C), anchor: "" };
  const tex = ch.tex;
  const re = /\\(chapter|section|subsection|subsubsection)(\*?)\s*\{|\\begin\{(figure|table|subfigure|equation|align|gather|multline)(\*?)\}|\\label\{([^}]+)\}|\\end\{(subfigure)\}/g;
  let m;
  let subIdx = 0;
  let figNum = null;
  ch.sectionNumbers = [];
  ch.eqRows = []; // per numbered-maths environment, in document order: the number of each row (or null)
  while ((m = re.exec(tex))) {
    if (m[1]) {
      const starred = m[2] === "*";
      if (m[1] === "chapter") continue;
      let num = null;
      if (!starred && C !== null) {
        if (m[1] === "section") {
          num = `${C}.${++sec}`;
          sub = subsub = 0;
        } else if (m[1] === "subsection") {
          num = `${C}.${sec}.${++sub}`;
          subsub = 0;
        } else num = `${C}.${sec}.${sub}.${++subsub}`;
      }
      ch.sectionNumbers.push(num);
      current = { kind: m[1] === "section" ? "section" : "section", number: num, anchor: null };
    } else if (m[3]) {
      const env = m[3];
      if (env === "figure") {
        figNum = `${C}.${++fig}`;
        subIdx = 0;
        current = { kind: "figure", number: figNum };
      } else if (env === "subfigure") {
        current = { kind: "figure", number: `${figNum}${"abcdefgh"[subIdx++]}`, parent: figNum };
      } else if (env === "table") current = { kind: "table", number: `${C}.${++tab}` };
      else if (MATH_NUMBERED.includes(env)) {
        // number the rows here and skip the environment body
        const starred = m[4] === "*";
        const endTok = `\\end{${env}${m[4]}}`;
        const end = tex.indexOf(endTok, re.lastIndex);
        const body = tex.slice(re.lastIndex, end);
        const rows = env === "multline" || env === "equation" ? [body] : splitTop(body, "\\\\");
        const nums = [];
        for (const row of rows) {
          if (!row.replace(/\\label\{[^}]*\}/g, "").trim()) {
            nums.push(null);
            continue;
          }
          const tagged = /\\tag\{/.test(row);
          const numbered = !starred && !/\\(nonumber|notag)\b/.test(row) && !tagged;
          const n = numbered ? `${C}.${++eq}` : tagged ? row.match(/\\tag\{([^}]*)\}/)[1] : null;
          nums.push(numbered ? n : null);
          for (const l of row.matchAll(/\\label\{([^}]+)\}/g)) labels[l[1]] = { kind: "equation", number: n, chapter: ch };
        }
        ch.eqRows.push(nums);
        re.lastIndex = end + endTok.length;
      }
    } else if (m[6]) {
      // back in the enclosing figure: its own \label follows its caption
      current = { kind: "figure", number: figNum };
    } else if (m[5]) {
      const l = m[5];
      if (!current) {
        note("unknown", `${ch.name}`, `label ${l} before anything numbered`);
        continue;
      }
      labels[l] = { kind: current.kind, number: current.number, chapter: ch, figure: current.parent };
    }
  }
}
chapters.forEach(numberChapter);

const KIND_NAME = { chapter: ["Chapter", "Chapters"], section: ["Section", "Sections"], figure: ["Figure", "Figures"], table: ["Table", "Tables"], equation: ["Equation", "Equations"] };

function refHref(label) {
  return `@ref:${label}`;
}
function refText(label, eqParens = true) {
  const l = labels[label];
  if (!l?.number) return "??";
  return l.kind === "equation" && eqParens ? `(${l.number})` : l.number;
}
function joinList(items) {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
/** \cref{a,b}: "Sections 2.3 and 2.4", each number a link (cleveref with capitalise, noabbrev). */
function cref(list, where) {
  const ls = list.split(",").map((s) => s.trim());
  for (const l of ls) if (!labels[l]) note("unknown", where, `reference to unknown label ${l}`);
  const groups = [];
  for (const l of ls) {
    const kind = labels[l]?.kind ?? "section";
    const g = groups.find((x) => x.kind === kind);
    if (g) g.items.push(l);
    else groups.push({ kind, items: [l] });
  }
  return joinList(
    groups.map((g) => {
      const name = KIND_NAME[g.kind][g.items.length > 1 ? 1 : 0];
      return `${name} ${joinList(g.items.map((l) => `\\href{${refHref(l)}}{${refText(l)}}`))}`;
    }),
  );
}

// ───────────── TikZ and figures ─────────────

const tikzJobs = [];
function tikzToImage(body, opt, where) {
  const src = `\\begin{tikzpicture}${body}\\end{tikzpicture}`;
  const hash = crypto.createHash("sha1").update(preamble).update(src).digest("hex").slice(0, 12);
  tikzJobs.push({ hash, src, where });
  return `\\includegraphics{__tikz/${hash}.svg}`;
}

function compileTikz() {
  const todo = tikzJobs.filter((j) => !fs.existsSync(path.join(FIG_OUT, "__tikz", `${j.hash}.svg`)));
  fs.mkdirSync(path.join(FIG_OUT, "__tikz"), { recursive: true });
  if (!todo.length) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openflux-tikz-"));
  const doc = `\\documentclass[11pt]{book}
${preambleRaw}
\\usepackage[active,tightpage]{preview}
\\PreviewEnvironment{tikzpicture}
\\setlength\\PreviewBorder{2pt}
\\begin{document}
${todo.map((j) => `${j.src}\n\\clearpage`).join("\n")}
\\end{document}
`;
  fs.writeFileSync(path.join(dir, "tikz.tex"), doc);
  try {
    execFileSync("pdflatex", ["-interaction=nonstopmode", "-halt-on-error", "tikz.tex"], { cwd: dir, stdio: "pipe", env: { ...process.env, TEXINPUTS: `${SOURCE}:${SOURCE}/figures:` } });
  } catch (e) {
    const log = fs.existsSync(path.join(dir, "tikz.log")) ? fs.readFileSync(path.join(dir, "tikz.log"), "utf8") : String(e);
    die(`TikZ compilation failed:\n${log.split("\n").filter((l) => l.startsWith("!")).slice(0, 10).join("\n")}\n(full log in ${dir})`);
  }
  todo.forEach((j, i) => {
    execFileSync("pdftocairo", ["-svg", "-f", String(i + 1), "-l", String(i + 1), path.join(dir, "tikz.pdf"), path.join(FIG_OUT, "__tikz", `${j.hash}.svg`)], { stdio: "pipe" });
  });
  fs.rmSync(dir, { recursive: true, force: true });
}

/** Converts a figure file of the course to something a browser shows; returns the served path. */
function figureFile(ref, where) {
  if (ref.startsWith("__tikz/")) return ref;
  const candidates = [ref, `${ref}.pdf`, `${ref}.png`, `${ref}.jpg`].map((r) => path.join(SOURCE, "figures", r));
  const file = candidates.find((f) => fs.existsSync(f));
  if (!file) {
    note("figures", where, `figure ${ref} not found`);
    return ref;
  }
  const relPath = path.relative(path.join(SOURCE, "figures"), file);
  const ext = path.extname(file).toLowerCase();
  if (ext === ".pdf") {
    const out = relPath.replace(/\.pdf$/i, ".svg");
    const dest = path.join(FIG_OUT, out);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (!fs.existsSync(dest) || fs.statSync(dest).mtimeMs < fs.statSync(file).mtimeMs) execFileSync("pdftocairo", ["-svg", "-f", "1", "-l", "1", file, dest], { stdio: "pipe" });
    return out;
  }
  if ([".png", ".jpg", ".jpeg", ".svg"].includes(ext)) {
    const dest = path.join(FIG_OUT, relPath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(file, dest);
    return relPath;
  }
  note("figures", where, `figure format ${ext} not supported (${ref})`);
  return relPath;
}

// ───────────── per-chapter TeX rewriting ─────────────

const BOXES = ["keyidea", "examfocus", "example", "lecture", "numbers", "jfyi", "pending"];
/** Text-mode commands pandoc converts or that only affect layout; anything else is reported. */
const KNOWN_TEXT_CMDS = new Set(
  (
    "begin end item section subsection subsubsection chapter paragraph label caption includegraphics centering footnote href textbf textit emph " +
    "texttt textsc textsuperscript textsubscript underline ensuremath ldots dots textendash textemdash noindent par newline linebreak " +
    "vspace hspace medskip smallskip bigskip hfill quad qquad small footnotesize scriptsize normalsize large Large tiny textwidth linewidth " +
    "addcontentsline markboth clearpage newpage pagebreak nopagebreak textbackslash textasciitilde LaTeX TeX today url mbox hbox " +
    "textrm textsf textmd textup sffamily bfseries itshape rmfamily ttfamily raggedright toprule midrule bottomrule hline cline multicolumn " +
    "multirow arraystretch arraybackslash renewcommand tabularnewline cdot times euro textdegree degree checkmark S P textquotesingle"
  ).split(" "),
);

function rewriteChapter(ch) {
  const where = (s) => `${ch.name}: ${s}`;
  let tex = ch.tex;
  // drop the chapter heading (the title comes from the course data) and front-matter page furniture
  tex = tex.replace(/\\chapter\*?\s*\{(?:[^{}]|\{[^{}]*\})*\}/, "").replace(/\\(addcontentsline|markboth)\{[^}]*\}(\{[^}]*\})?(\{[^}]*\})?/g, "");

  // \texorpdfstring{TeX}{PDF text}: the TeX version
  tex = replaceCmd(tex, "texorpdfstring", 2, ([t]) => t);
  // pandoc cannot read @{} in a \multicolumn column spec
  tex = replaceCmd(tex, "multicolumn", 2, ([n, spec]) => `\\multicolumn{${n}}{${spec.replace(/@\{\}/g, "") || "l"}}`);

  // TikZ pictures to SVG files
  tex = replaceEnvs(tex, "tikzpicture", (body) => tikzToImage(body, null, ch.name));

  // self-tests: one question per \item; answers and pointers move behind the reveal
  tex = replaceEnvs(tex, "selftest", (body) =>
    splitTop(body, "\\item")
      .slice(1)
      .map((item) => {
        let q = item;
        const exam = /\\pastexam\b/.test(q);
        q = q.replace(/\\pastexam\b(\{\})?/g, "");
        const pointers = [];
        q = replaceCmd(q, "seesec", 1, ([l]) => (pointers.push(l), ""));
        const answers = [];
        let k;
        while ((k = q.search(/\(Answer:/)) !== -1) {
          const e = groupEnd(q, k);
          if (e === -1) break;
          answers.push(q.slice(k + 1, e - 1).replace(/^Answer:\s*/, ""));
          q = q.slice(0, k).trimEnd() + q.slice(e);
        }
        const ans = [...answers.map((a) => `${a}\n\n`), pointers.length ? `See ${pointers.map((p) => cref(p, where("selftest"))).join("; ")}.` : ""].join("");
        return `\\begin{${exam ? "stqexam" : "stq"}}\n${q.trim()}\n${ans ? `\\begin{sta}\n${ans}\n\\end{sta}\n` : ""}\\end{${exam ? "stqexam" : "stq"}}\n`;
      })
      .join("\n"),
  );
  if (/\\pastexam\b/.test(tex)) {
    tex = tex.replace(/\\pastexam\b(\{\})?/g, "\\textsc{[past exam]}");
  }

  // course boxes: the optional title becomes an explicit title block
  for (const box of BOXES) {
    const re = new RegExp(`\\\\begin\\{${box}\\}`, "g");
    let out = "";
    let last = 0;
    let m;
    while ((m = re.exec(tex))) {
      let i = m.index + m[0].length;
      let title = null;
      if (tex[i] === "[") {
        const e = groupEnd(tex, i);
        const opts = tex.slice(i + 1, e - 1);
        const t = opts.match(/title\s*=\s*\{/);
        if (t) {
          const s = opts.indexOf("{", t.index);
          title = opts.slice(s + 1, groupEnd(opts, s) - 1);
        }
        const rest = opts.replace(/title\s*=\s*\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/, "").replace(/[,\s]/g, "");
        // breakable and unbreakable only control page breaks in the PDF
        if (rest.replace(/(un)?breakable/g, "")) note("unknown", where(box), `box options ignored: ${rest}`);
        i = e;
      }
      out += tex.slice(last, m.index) + `\\begin{${box}}` + (title ? `\\begin{boxtitle}${title}\\end{boxtitle}` : "");
      last = i;
    }
    tex = out + tex.slice(last);
  }

  // subfigures: panels inline, their captions in front of the figure caption
  tex = replaceEnvs(tex, "figure", (body) => {
    const subs = [];
    let b = replaceEnvs(body, "subfigure", (sb) => {
      const cap = replaceCmd(sb, "caption", 1, ([c]) => (subs.push(c), ""), true).replace(/^\[[^\]]*\]\{[^}]*\}/, "");
      return cap.replace(/\\centering/g, "");
    });
    if (subs.length) {
      b = replaceCmd(b, "caption", 1, ([c]) => `\\caption{${subs.map((s, i) => `(${"abcdefgh"[i]}) ${s}.`).join(" ")} ${c}}`, true);
      note("notes", where("figure"), `${subs.length} subfigures shown side by side, their captions joined into the figure caption`);
    }
    return `\\begin{figure}${b}\\end{figure}`;
  });

  // numbered maths: equation numbers become \tag{...}, the environment its starred form.
  // One pass in document order, using the numbers of the numbering pass.
  {
    const re = /\\begin\{(equation|align|gather|multline)(\*?)\}/g;
    let out = "";
    let last = 0;
    let k = 0;
    let m;
    while ((m = re.exec(tex))) {
      const [, env, star] = m;
      const endTok = `\\end{${env}${star}}`;
      const end = tex.indexOf(endTok, re.lastIndex);
      const body = tex.slice(re.lastIndex, end);
      const rows = env === "multline" || env === "equation" ? [body] : splitTop(body, "\\\\");
      const nums = ch.eqRows[k++] ?? [];
      const outRows = rows.map((row, i) => {
        const r = row.replace(/\\label\{[^}]+\}/g, "").replace(/\\(nonumber|notag)\b/g, "");
        return nums[i] ? `${r} \\tag{${nums[i]}}` : r;
      });
      if (env === "multline") note("notes", where("multline"), "multline shown as gathered lines");
      const target = env === "multline" ? "gather*" : `${env}*`;
      out += tex.slice(last, m.index) + `\\begin{${target}}${outRows.join("\\\\")}\\end{${target}}`;
      last = end + endTok.length;
      re.lastIndex = last;
    }
    tex = out + tex.slice(last);
    if (k !== ch.eqRows.length) die(`${ch.name}: numbered maths environments changed between passes (${k} vs ${ch.eqRows.length})`);
  }

  // references
  tex = replaceCmd(tex, "seesec", 1, ([l]) => `\\textsc{(see ${cref(l, where("seesec"))})}`);
  tex = replaceCmd(tex, "Cref", 1, ([l]) => cref(l, where("Cref")));
  tex = replaceCmd(tex, "cref", 1, ([l]) => cref(l, where("cref")));
  tex = replaceCmd(tex, "eqref", 1, ([l]) => `\\href{${refHref(l)}}{${refText(l)}}`);
  tex = replaceCmd(tex, "ref", 1, ([l]) => `\\href{${refHref(l)}}{${refText(l, false)}}`);

  // provenance tags
  tex = replaceCmd(tex, "slideref", 2, ([deck, slides]) => `\\textsc{[deck ${deck}, slides ${slides}]}\n\n`);

  // units
  tex = siunitx(tex, ch.name);

  // audit: text-mode commands pandoc may drop
  const textOnly = tex
    .replace(/\$\$[\s\S]*?\$\$|\$[^$]*\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)/g, " ")
    .replace(/\\begin\{(equation|align|gather|multline)\*?\}[\s\S]*?\\end\{\1\*?\}/g, " ")
    .replace(/\\ensuremath\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g, " ");
  const seen = {};
  for (const m of textOnly.matchAll(/\\([a-zA-Z]+)/g)) if (!KNOWN_TEXT_CMDS.has(m[1]) && !PANDOC_MACRO_NAMES.has(m[1])) seen[m[1]] = (seen[m[1]] ?? 0) + 1;
  for (const [cmd, n] of Object.entries(seen)) note("unknown", ch.name, `\\${cmd} in text (${n}x): pandoc may drop it; check the chapter`);

  return tex;
}

// ───────────── pandoc AST to blocks ─────────────

function pandoc(tex) {
  const out = execFileSync("pandoc", ["-f", "latex", "-t", "json"], { input: `${pandocMacros}\n${tex}`, maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(out.toString());
}

function cleanMath(t) {
  let s = t;
  // \ensuremath{...} from siunitx and macros: KaTeX has no \ensuremath
  while (s.includes("\\ensuremath{")) s = s.replace("\\ensuremath{", "{");
  return s.replace(/\\label\{[^}]*\}/g, "").trim();
}

function convertChapter(ch, ast) {
  const footnotes = [];
  let headerIdx = 0;
  const minLevel = Math.min(...ast.blocks.filter((b) => b.t === "Header").map((b) => b.c[0]), 9);

  const mathCheck = (tex, display) => {
    try {
      katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: "ignore" });
    } catch (e) {
      note("math", ch.name, `${e.message.split("\n")[0]}: ${tex.slice(0, 140)}`);
    }
  };

  const inl = (xs) => {
    const out = [];
    const push = (x) => {
      const prev = out[out.length - 1];
      if (x.t === "text" && prev?.t === "text") prev.v += x.v;
      else out.push(x);
    };
    for (const x of xs ?? []) {
      switch (x.t) {
        case "Str":
          push({ t: "text", v: x.c });
          break;
        case "Space":
        case "SoftBreak":
          push({ t: "text", v: " " });
          break;
        case "LineBreak":
          out.push({ t: "break" });
          break;
        case "Emph":
        case "Underline":
          out.push({ t: "em", c: inl(x.c) });
          break;
        case "Strong":
          out.push({ t: "strong", c: inl(x.c) });
          break;
        case "Superscript":
          out.push({ t: "sup", c: inl(x.c) });
          break;
        case "Subscript":
          out.push({ t: "sub", c: inl(x.c) });
          break;
        case "SmallCaps":
          out.push({ t: "note", c: inl(x.c) });
          break;
        case "Strikeout":
          out.push(...inl(x.c));
          note("notes", ch.name, "strikeout shown as plain text");
          break;
        case "Quoted":
          push({ t: "text", v: x.c[0].t === "SingleQuote" ? "‘" : "“" });
          inl(x.c[1]).forEach(push);
          push({ t: "text", v: x.c[0].t === "SingleQuote" ? "’" : "”" });
          break;
        case "Code":
          out.push({ t: "code", v: x.c[1] });
          break;
        case "Math": {
          const tex = cleanMath(x.c[1]);
          const display = x.c[0].t === "DisplayMath";
          mathCheck(tex, display);
          out.push(display ? { t: "__display", tex } : { t: "math", tex });
          break;
        }
        case "Link":
          out.push({ t: "link", href: x.c[2][0], c: inl(x.c[1]) });
          break;
        case "Image":
          out.push({ t: "__image", src: x.c[2][0], attrs: Object.fromEntries(x.c[0][2]) });
          break;
        case "Note": {
          const n = footnotes.length + 1;
          footnotes.push({ n, c: blocks(x.c) });
          out.push({ t: "fnref", n });
          break;
        }
        case "Span":
        case "Cite":
          inl(x.t === "Cite" ? x.c[1] : x.c[1]).forEach(push);
          break;
        case "RawInline":
          note("unknown", ch.name, `raw ${x.c[0]}: ${x.c[1].slice(0, 80)}`);
          push({ t: "text", v: x.c[1] });
          break;
        default:
          note("unknown", ch.name, `inline ${x.t}`);
      }
    }
    // trim
    if (out[0]?.t === "text") out[0].v = out[0].v.replace(/^\s+/, "");
    const lastX = out[out.length - 1];
    if (lastX?.t === "text") lastX.v = lastX.v.replace(/\s+$/, "");
    return out.filter((x) => !(x.t === "text" && x.v === ""));
  };

  const widthOf = (attrs) => {
    const w = attrs?.width;
    const m = w?.match(/^([\d.]+)\\?(textwidth|linewidth)$/) || w?.match(/^([\d.]+)%$/);
    if (!m) return undefined;
    return m[2] ? Number(m[1]) : Number(m[1]) / 100;
  };

  /** A paragraph may hold display maths and images: split them into blocks. */
  const para = (xs) => {
    const items = inl(xs);
    const out = [];
    let cur = [];
    const flush = () => {
      const c = cur.filter((x, i) => !(x.t === "text" && /^\s*$/.test(x.v) && (i === 0 || i === cur.length - 1)));
      if (c.length) out.push({ t: "para", c });
      cur = [];
    };
    for (const x of items) {
      if (x.t === "__display") {
        flush();
        out.push({ t: "math", tex: x.tex });
      } else if (x.t === "__image") {
        flush();
        const src = figureFile(x.src, ch.name);
        out.push({ t: "figure", src, alt: "Diagram without a caption in the source", width: widthOf(x.attrs) });
        note("figures", ch.name, `image ${x.src} outside a figure: no caption or alt text in the source`);
      } else cur.push(x);
    }
    flush();
    return out;
  };

  const tableCells = (rows) => rows.map((r) => r[1].map((cell) => inl(cell[4].flatMap((b) => (b.t === "Plain" || b.t === "Para" ? [...b.c, { t: "Space" }] : [])))));

  function blocks(bs) {
    const out = [];
    for (const b of bs ?? []) {
      switch (b.t) {
        case "Header": {
          const [lvl, attr, content] = b.c;
          const num = ch.sectionNumbers[headerIdx++] ?? null;
          const level = Math.min(4, lvl - minLevel + 2);
          out.push({ t: "heading", level, id: attr[0] || `section-${headerIdx}`, c: inl(content), ...(num ? { number: num } : {}) });
          break;
        }
        case "Para":
        case "Plain":
          out.push(...para(b.c));
          break;
        case "BulletList":
          out.push({ t: "list", ordered: false, items: b.c.map(blocks) });
          break;
        case "OrderedList":
          out.push({ t: "list", ordered: true, ...(b.c[0][0] !== 1 ? { start: b.c[0][0] } : {}), items: b.c[1].map(blocks) });
          break;
        case "DefinitionList":
          out.push({ t: "deflist", items: b.c.map(([term, defs]) => ({ term: inl(term), def: defs.flatMap(blocks) })) });
          break;
        case "BlockQuote":
          out.push({ t: "quote", c: blocks(b.c) });
          break;
        case "CodeBlock":
          out.push({ t: "code", v: b.c[1] });
          break;
        case "HorizontalRule":
        case "Null":
          break;
        case "LineBlock":
          b.c.forEach((l) => out.push({ t: "para", c: inl(l) }));
          break;
        case "Div": {
          const cls = b.c[0][1];
          const kids = b.c[1];
          const kind = cls.find((c) => BOXES.includes(c) || ["stq", "stqexam", "sta", "boxtitle"].includes(c));
          if (kind && BOXES.includes(kind)) {
            let title;
            let rest = kids;
            if (kids[0]?.t === "Div" && kids[0].c[0][1].includes("boxtitle")) {
              title = inl(kids[0].c[1].flatMap((k) => k.c ?? []));
              rest = kids.slice(1);
            }
            const content = blocks(rest);
            if (kind === "example") out.push({ t: "example", ...(title ? { title } : {}), c: content });
            else out.push({ t: "callout", kind, ...(title ? { title } : {}), c: content });
          } else if (kind === "stq" || kind === "stqexam") {
            const ans = kids.find((k) => k.t === "Div" && k.c[0][1].includes("sta"));
            const q = blocks(kids.filter((k) => k !== ans));
            out.push({ t: "quiz", question: q, ...(ans ? { answer: blocks(ans.c[1]) } : {}), ...(kind === "stqexam" ? { pastExam: true } : {}) });
          } else {
            if (cls.length && !cls.includes("center")) note("notes", ch.name, `environment ${cls.join(" ")} shown as plain content`);
            out.push(...blocks(kids));
          }
          break;
        }
        case "Figure": {
          const [attr, caption, content] = b.c;
          const imgs = [];
          const walk = (x) => {
            if (Array.isArray(x)) x.forEach(walk);
            else if (x && typeof x === "object") {
              if (x.t === "Image") imgs.push(x);
              else if (x.c !== undefined) walk(x.c);
            }
          };
          walk(content);
          const cap = inl(caption[1].flatMap((cb) => [...(cb.c ?? []), { t: "Space" }]));
          const id = attr[0] || undefined;
          const number = id && labels[id]?.number ? labels[id].number : undefined;
          if (!imgs.length) {
            note("figures", ch.name, `figure ${id ?? ""} without an image`);
            out.push(...blocks(content));
            if (cap.length) out.push({ t: "para", c: cap });
            break;
          }
          const [first, ...more] = imgs.map((im) => ({ src: figureFile(im.c[2][0], ch.name), width: widthOf(Object.fromEntries(im.c[0][2])) }));
          if (!id) note("figures", ch.name, `figure without a label (number unknown): ${plainText(cap).slice(0, 60)}`);
          out.push({
            t: "figure",
            ...(id ? { id } : {}),
            ...(number ? { number } : {}),
            src: first.src,
            alt: plainText(cap) || "Figure without a caption in the source",
            ...(cap.length ? { caption: cap } : {}),
            ...(first.width ? { width: first.width } : {}),
            ...(more.length ? { extra: more } : {}),
          });
          break;
        }
        case "Table": {
          const [attr, caption, colspecs, head, bodies] = b.c;
          const align = colspecs.map(([a]) => ({ AlignLeft: "l", AlignRight: "r", AlignCenter: "c" })[a.t] ?? null);
          const headRows = tableCells(head[1]);
          const bodyRows = bodies.flatMap((bd) => tableCells([...bd[2], ...bd[3]]));
          const cap = inl((caption[1] ?? []).flatMap((cb) => [...(cb.c ?? []), { t: "Space" }]));
          const id = attr[0] || undefined;
          const merged = [head[1], ...bodies.flatMap((bd) => [bd[2], bd[3]])].flat().some((row) => row[1].some((cell) => cell[2] !== 1 || cell[3] !== 1));
          if (merged) note("notes", ch.name, `table ${id ?? ""} has merged cells; shown unmerged`);
          out.push({
            t: "table",
            ...(id ? { id } : {}),
            ...(id && labels[id]?.number ? { number: labels[id].number } : {}),
            ...(cap.length ? { caption: cap } : {}),
            align,
            head: headRows[0] ?? [],
            rows: [...headRows.slice(1), ...bodyRows],
          });
          break;
        }
        case "RawBlock":
          note("unknown", ch.name, `raw ${b.c[0]} block`);
          out.push({ t: "unconverted", format: b.c[0], source: b.c[1], note: "a block the converter does not know" });
          break;
        default:
          note("unknown", ch.name, `block ${b.t}`);
      }
    }
    return out;
  }

  const result = blocks(ast.blocks);
  if (footnotes.length) result.push({ t: "footnotes", items: footnotes });
  return result;
}

function plainText(c) {
  return (c ?? [])
    .map((x) => (x.t === "text" ? x.v : x.t === "math" ? x.tex : x.t === "code" ? x.v : x.c ? plainText(x.c) : ""))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

// ───────────── run ─────────────

const converted = [];
for (const ch of chapters) {
  const tex = rewriteChapter(ch);
  // IMPORT_DEBUG=<dir> keeps the rewritten TeX that pandoc reads, for checking a conversion.
  if (process.env.IMPORT_DEBUG) fs.writeFileSync(path.join(process.env.IMPORT_DEBUG, `${ch.name}.tex`), tex);
  converted.push({ ch, ast: pandoc(tex) });
}
compileTikz();
if (process.env.IMPORT_DEBUG) fs.writeFileSync(path.join(process.env.IMPORT_DEBUG, "labels.json"), JSON.stringify(Object.fromEntries(Object.entries(labels).map(([k, v]) => [k, { kind: v.kind, number: v.number }])), null, 1));

for (const item of converted) item.blocks = convertChapter(item.ch, item.ast);

// equation anchors: each display block that shows a tag gets the first tag's id
{
  const walk = (x) => {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") {
      if (x.t === "math" && typeof x.tex === "string") {
        const tags = [...x.tex.matchAll(/\\tag\{([^}]*)\}/g)].map((m) => m[1]);
        if (tags.length) {
          x.id = `eq-${tags[0].replace(/[^a-zA-Z0-9]+/g, "-")}`;
          for (const t of tags) tagAnchor[t] = x.id;
        }
      }
      Object.values(x).forEach(walk);
    }
  };
  converted.forEach((c) => walk(c.blocks));
}

// resolve @ref: links now that every chapter's anchors are known
const resolve = (label) => {
  const l = labels[label];
  if (!l) return "#";
  const base = `/learn/${COURSE_ID}/${l.chapter.id}`;
  if (l.kind === "chapter") return base;
  if (l.kind === "equation") {
    if (!tagAnchor[l.number]) note("unknown", l.chapter.name, `equation ${label} (${l.number}) has no anchor in the output`);
    return `${base}#${tagAnchor[l.number] ?? ""}`;
  }
  if (l.kind === "figure" && l.figure) return `${base}#${Object.keys(labels).find((k) => labels[k].kind === "figure" && labels[k].number === l.figure) ?? ""}`;
  return `${base}#${label}`;
};
const fixLinks = (x) => {
  if (Array.isArray(x)) x.forEach(fixLinks);
  else if (x && typeof x === "object") {
    if (x.t === "link" && x.href.startsWith("@ref:")) x.href = resolve(x.href.slice(5));
    Object.values(x).forEach(fixLinks);
  }
};
converted.forEach((c) => fixLinks(c.blocks));

// ───────────── write ─────────────

const lecturers = (meta.lecturers ?? []).join(" and ");
const course = {
  format: "openflux.course/v0",
  id: COURSE_ID,
  title: meta.title,
  subject: args.subject || "power-systems",
  summary: `Personal study notes for the ${INSTITUTION} course ${meta.title}${courseMacros.coursecode ? ` (${courseMacros.coursecode})` : ""}, academic year ${meta.academic_year ?? ""}, written from the lectures and slides of ${lecturers}.`,
  authors: ["Personal study notes (student)"],
  licence: { id: "private", name: "Personal study notes; not for redistribution" },
  visibility: "private",
  notice:
    `Unofficial study text written from the slides, the lecture recordings and the course literature of ${meta.title} (${INSTITUTION}${courseMacros.coursecode ? `, ${courseMacros.coursecode}` : ""}), ` +
    `taught by ${lecturers}. It is not an official ${INSTITUTION} publication and contains figures taken from the course slides. ` +
    "When in doubt, the official slides and what is said in class are the reference.",
  updated: meta.last_updated,
  chapters: converted.map(({ ch }) => ({
    id: ch.id,
    number: ch.number,
    title: ch.title,
    ...(ch.status === "in-progress" ? { status: "in-progress" } : {}),
  })),
};
fs.writeFileSync(path.join(OUT, "course.json"), JSON.stringify(course, null, 2) + "\n");
for (const { ch, blocks } of converted) fs.writeFileSync(path.join(OUT, "chapters", `${ch.id}.json`), JSON.stringify({ source: path.relative(SOURCE, ch.path), blocks }) + "\n");

const count = (t) => converted.reduce((n, c) => n + JSON.stringify(c.blocks).split(`"t":"${t}"`).length - 1, 0);
const lines = [
  `# Import report: ${meta.title}`,
  "",
  `Imported ${new Date().toISOString()} from ${SOURCE}. Private course: never commit this folder.`,
  "",
  `Chapters: ${chapters.length}. Maths (inline and display): ${count("math")}. Figures: ${count("figure")} (${tikzJobs.length} from TikZ). Tables: ${count("table")}. ` +
    `Worked examples: ${count("example")}. Callouts: ${count("callout")}. Self-test questions: ${count("quiz")}. Footnotes: ${count("fnref")}. Labels: ${Object.keys(labels).length}.`,
  "",
  "Not imported: files outside the book that main.tex builds (for example exam_questions.md, PROGRESS.md, changelog.json); they are authoring notes.",
  "",
];
for (const [key, title] of [
  ["unknown", "Constructs the converter does not know (check these chapters)"],
  ["math", "Maths KaTeX cannot typeset (shown as source)"],
  ["figures", "Figures"],
  ["notes", "Presentation changes"],
]) {
  lines.push(`## ${title}`, "");
  if (!report[key].length) lines.push("None.", "");
  else {
    const grouped = {};
    for (const r of report[key]) grouped[`${r.where}: ${r.msg}`] = (grouped[`${r.where}: ${r.msg}`] ?? 0) + 1;
    for (const [k, n] of Object.entries(grouped)) lines.push(`- ${k}${n > 1 ? ` (${n}x)` : ""}`);
    lines.push("");
  }
}
fs.writeFileSync(path.join(OUT, "import-report.md"), lines.join("\n"));
console.log(lines.slice(4, 5).join("\n"));
console.log(`Unknown constructs: ${report.unknown.length}, maths errors: ${report.math.length}, figure notes: ${report.figures.length}. Report: ${path.join(OUT, "import-report.md")}`);
