/**
 * Markdown lessons to `openflux.course/v0` blocks.
 *
 * Syntax: CommonMark with GFM tables and task lists, `$...$` and `$$...$$`
 * maths (remark-math), and directives (remark-directive):
 *
 *   :::keyidea[Optional title]     callout; also note, examfocus, lecture,
 *   ...                            numbers, jfyi, pending, warning
 *   :::
 *
 *   ::::example[Title]             worked example; an inner :::solution
 *   ...                            container holds the solution. A container
 *   :::solution                    that holds another needs MORE colons
 *   ...                            than the one inside it (micromark rule)
 *   :::
 *   ::::
 *
 *   ::::quiz{exam}                 self-test question; a task list gives
 *   Question text                  multiple-choice options ([x] = correct),
 *   - [ ] wrong                    an inner :::answer container the answer
 *   - [x] right
 *   ::::
 *
 *   ::interactive[Caption]{component="per-unit" vbase=150}
 *   ::tool[Open in the grid workbench]{href="/engineer/grid?case=pglib_case14_ieee"}
 *
 *   :sub[...] and :sup[...]        subscript and superscript in text
 *
 * An image alone in a paragraph becomes a figure (its title is the caption).
 * Anything the converter does not know is an error, so content never
 * disappears silently.
 */

import type { Content, Parent, Root } from "mdast";
import remarkDirective from "remark-directive";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { type Block, type CalloutKind, type Inline, type QuizChoice, plain, slug } from "./model";

const CALLOUTS = new Set<CalloutKind>(["note", "keyidea", "examfocus", "lecture", "numbers", "jfyi", "pending", "warning"]);

export class ContentError extends Error {}

interface Ctx {
  file: string;
  ids: Set<string>;
}

// Directive and math nodes are added to mdast by the plugins; describe the parts we use.
type Attrs = Record<string, string | null | undefined>;
type AnyNode = Content & {
  name?: string;
  attributes?: Attrs | null;
  value?: string;
  data?: { directiveLabel?: boolean };
  children?: AnyNode[];
};

function fail(ctx: Ctx, node: { position?: { start: { line: number } } }, msg: string): never {
  throw new ContentError(`${ctx.file}:${node.position?.start.line ?? "?"}: ${msg}`);
}

function inlines(nodes: AnyNode[], ctx: Ctx): Inline[] {
  const out: Inline[] = [];
  for (const n of nodes) {
    switch (n.type) {
      case "text":
        out.push({ t: "text", v: (n as { value: string }).value });
        break;
      case "emphasis":
        out.push({ t: "em", c: inlines(n.children ?? [], ctx) });
        break;
      case "strong":
        out.push({ t: "strong", c: inlines(n.children ?? [], ctx) });
        break;
      case "inlineCode":
        out.push({ t: "code", v: n.value ?? "" });
        break;
      case "inlineMath" as string:
        out.push({ t: "math", tex: n.value ?? "" });
        break;
      case "link":
        out.push({ t: "link", href: (n as { url: string }).url, c: inlines(n.children ?? [], ctx) });
        break;
      case "break":
        out.push({ t: "break" });
        break;
      case "textDirective" as string:
        if (n.name === "sub" || n.name === "sup") out.push({ t: n.name, c: inlines(n.children ?? [], ctx) });
        else fail(ctx, n, `unknown text directive :${n.name}`);
        break;
      default:
        fail(ctx, n, `unsupported inline element ${n.type}`);
    }
  }
  return out;
}

/** Number, boolean or string from a directive attribute. */
function attrValue(v: string | null | undefined): string | number | boolean {
  if (v === null || v === undefined || v === "") return true;
  if (v === "true") return true;
  if (v === "false") return false;
  if (/^-?\d+(\.\d+)?(e-?\d+)?$/i.test(v)) return Number(v);
  return v;
}

/** Splits a container directive into its label (title) and body. */
function labelAndBody(n: AnyNode, ctx: Ctx): { title?: Inline[]; body: AnyNode[] } {
  const kids = n.children ?? [];
  if (kids[0]?.type === "paragraph" && kids[0].data?.directiveLabel) return { title: inlines(kids[0].children ?? [], ctx), body: kids.slice(1) };
  return { body: kids };
}

function heading(n: AnyNode & { depth: number }, ctx: Ctx): Block | null {
  const c = inlines(n.children ?? [], ctx);
  if (n.depth === 1) return null; // the chapter title comes from course.json
  let id = slug(plain(c));
  for (let i = 2; ctx.ids.has(id); i++) id = `${slug(plain(c))}-${i}`;
  ctx.ids.add(id);
  return { t: "heading", level: Math.min(4, n.depth) as 2 | 3 | 4, id, c };
}

function blocks(nodes: AnyNode[], ctx: Ctx): Block[] {
  const out: Block[] = [];
  for (const n of nodes) {
    switch (n.type) {
      case "heading": {
        const h = heading(n as AnyNode & { depth: number }, ctx);
        if (h) out.push(h);
        break;
      }
      case "paragraph": {
        const kids = n.children ?? [];
        const onlyImage = kids.length === 1 && kids[0].type === "image";
        if (onlyImage) {
          const img = kids[0] as unknown as { url: string; alt?: string; title?: string | null };
          if (!img.alt) fail(ctx, n, "figure without alt text");
          out.push({ t: "figure", src: img.url, alt: img.alt!, caption: img.title ? [{ t: "text", v: img.title }] : undefined });
        } else {
          // A leftover fence means the directive nesting is wrong (see the header); never render it as text.
          if (kids.length === 1 && kids[0].type === "text" && /^:{2,}\s*$/.test(kids[0].value ?? "")) fail(ctx, n, "unbalanced directive fence: an outer container needs more colons than the one inside it");
          out.push({ t: "para", c: inlines(kids, ctx) });
        }
        break;
      }
      case "math" as string:
        out.push({ t: "math", tex: n.value ?? "" });
        break;
      case "list": {
        const l = n as AnyNode & { ordered?: boolean; start?: number | null };
        out.push({
          t: "list",
          ordered: !!l.ordered,
          start: l.ordered && l.start && l.start !== 1 ? l.start : undefined,
          items: (l.children ?? []).map((it) => blocks(it.children ?? [], ctx)),
        });
        break;
      }
      case "blockquote":
        out.push({ t: "quote", c: blocks(n.children ?? [], ctx) });
        break;
      case "code": {
        const c = n as AnyNode & { lang?: string | null };
        out.push({ t: "code", lang: c.lang ?? undefined, v: c.value ?? "" });
        break;
      }
      case "table": {
        const tb = n as AnyNode & { align?: ("left" | "right" | "center" | null)[] };
        const rows = (tb.children ?? []).map((row) => (row.children ?? []).map((cell) => inlines(cell.children ?? [], ctx)));
        out.push({
          t: "table",
          align: tb.align?.map((a) => (a === "left" ? "l" : a === "right" ? "r" : a === "center" ? "c" : null)),
          head: rows[0] ?? [],
          rows: rows.slice(1),
        });
        break;
      }
      case "thematicBreak":
        break;
      case "containerDirective" as string:
        out.push(container(n, ctx));
        break;
      case "leafDirective" as string:
        out.push(leaf(n, ctx));
        break;
      case "html":
        fail(ctx, n, "raw HTML is not allowed in lessons");
        break;
      default:
        fail(ctx, n, `unsupported block element ${n.type}`);
    }
  }
  return out;
}

function container(n: AnyNode, ctx: Ctx): Block {
  const name = n.name ?? "";
  const { title, body } = labelAndBody(n, ctx);
  if (CALLOUTS.has(name as CalloutKind)) return { t: "callout", kind: name as CalloutKind, title, c: blocks(body, ctx) };
  if (name === "example") {
    const sol = body.find((b) => b.type === ("containerDirective" as string) && b.name === "solution");
    return {
      t: "example",
      title,
      c: blocks(
        body.filter((b) => b !== sol),
        ctx,
      ),
      solution: sol ? blocks(labelAndBody(sol, ctx).body, ctx) : undefined,
    };
  }
  if (name === "quiz") {
    const ans = body.find((b) => b.type === ("containerDirective" as string) && b.name === "answer");
    const choiceList = body.find(
      (b) => b.type === "list" && (b.children ?? []).length > 0 && (b.children ?? []).every((it) => typeof (it as { checked?: boolean | null }).checked === "boolean"),
    );
    const question = blocks(
      body.filter((b) => b !== ans && b !== choiceList),
      ctx,
    );
    const choices: QuizChoice[] | undefined = choiceList
      ? (choiceList.children ?? []).map((it) => {
          const para = (it.children ?? [])[0];
          return { c: inlines(para?.children ?? [], ctx), correct: !!(it as { checked?: boolean }).checked };
        })
      : undefined;
    if (choices && !choices.some((c) => c.correct)) fail(ctx, n, "quiz without a correct choice");
    if (!choices && !ans) fail(ctx, n, "quiz needs choices or an :::answer");
    return { t: "quiz", question, choices, answer: ans ? blocks(labelAndBody(ans, ctx).body, ctx) : undefined, pastExam: n.attributes?.exam !== undefined };
  }
  return fail(ctx, n, `unknown container :::${name}`);
}

function leaf(n: AnyNode, ctx: Ctx): Block {
  const attrs = n.attributes ?? {};
  const label = inlines(n.children ?? [], ctx);
  if (n.name === "interactive") {
    const component = attrs.component;
    if (!component) fail(ctx, n, "::interactive needs component=");
    const props: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(attrs)) if (k !== "component") props[k] = attrValue(v);
    return { t: "interactive", component: component!, props, caption: label.length ? label : undefined };
  }
  if (n.name === "tool") {
    if (!attrs.href) fail(ctx, n, "::tool needs href=");
    return { t: "tool", href: attrs.href!, label: plain(label), c: [] };
  }
  return fail(ctx, n, `unknown directive ::${n.name}`);
}

/** Parses one Markdown chapter into blocks. Throws ContentError with file:line on anything unknown. */
export function markdownToBlocks(source: string, file = "chapter.md"): Block[] {
  const tree = unified().use(remarkParse).use(remarkGfm).use(remarkMath).use(remarkDirective).parse(source) as Root;
  const ctx: Ctx = { file, ids: new Set() };
  return blocks((tree as Parent).children as AnyNode[], ctx);
}

