import { CopyCode } from "@/components/CopyCode";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { Interactive } from "./interactive";
import { renderMath } from "./math";
import { type Block, type CalloutKind, type Inline, spoken } from "./model";
import { Quiz } from "./Quiz";

/**
 * Renders `openflux.course/v0` blocks to HTML on the server. Maths is
 * typeset by KaTeX here, so reading a chapter needs no client script;
 * only quizzes and interactive components hydrate.
 */

const CALLOUT_TITLE: Record<CalloutKind, string> = {
  note: "Note",
  keyidea: "Key idea",
  examfocus: "Exam focus",
  lecture: "From the lecture",
  numbers: "Numbers to know",
  jfyi: "Context",
  pending: "This chapter is unfinished",
  warning: "Caution",
};

export interface RenderCtx {
  /** URL prefix for relative figure paths of this course. */
  assetBase: string;
}

function isExternal(href: string): boolean {
  return /^https?:\/\//.test(href);
}

export function Inlines({ c }: { c: Inline[] }): ReactNode {
  return c.map((x, i) => {
    switch (x.t) {
      case "text":
        return <Fragment key={i}>{x.v}</Fragment>;
      case "em":
        return (
          <em key={i}>
            <Inlines c={x.c} />
          </em>
        );
      case "strong":
        return (
          <strong key={i}>
            <Inlines c={x.c} />
          </strong>
        );
      case "code":
        return <code key={i}>{x.v}</code>;
      case "math":
        return <span key={i} className="math-inline" dangerouslySetInnerHTML={{ __html: renderMath(x.tex, false) }} />;
      case "link":
        return isExternal(x.href) ? (
          <a key={i} href={x.href}>
            <Inlines c={x.c} />
          </a>
        ) : (
          <Link key={i} href={x.href}>
            <Inlines c={x.c} />
          </Link>
        );
      case "sub":
        return (
          <sub key={i}>
            <Inlines c={x.c} />
          </sub>
        );
      case "sup":
        return (
          <sup key={i}>
            <Inlines c={x.c} />
          </sup>
        );
      case "note":
        return (
          <span key={i} className="inline-note">
            <Inlines c={x.c} />
          </span>
        );
      case "fnref":
        return (
          <sup key={i} className="fnref" id={`fnref-${x.n}`}>
            <a href={`#fn-${x.n}`} aria-label={`Footnote ${x.n}`}>
              {x.n}
            </a>
          </sup>
        );
      case "break":
        return <br key={i} />;
    }
  });
}

function figureSrc(src: string, ctx: RenderCtx): string {
  return src.startsWith("/") || isExternal(src) ? src : `${ctx.assetBase}/${src}`;
}

export function Blocks({ blocks, ctx }: { blocks: Block[]; ctx: RenderCtx }): ReactNode {
  return blocks.map((b, i) => <BlockView key={i} b={b} ctx={ctx} />);
}

function BlockView({ b, ctx }: { b: Block; ctx: RenderCtx }): ReactNode {
  switch (b.t) {
    case "heading": {
      const H = `h${b.level}` as "h2" | "h3" | "h4";
      return (
        <H id={b.id}>
          {b.number && <span className="heading-number">{b.number}</span>}
          <Inlines c={b.c} />
          <a className="anchor" href={`#${b.id}`} aria-label="Link to this section">
            #
          </a>
        </H>
      );
    }
    case "para":
      return (
        <p>
          <Inlines c={b.c} />
        </p>
      );
    case "math":
      return <div className="math-display" id={b.id} dangerouslySetInnerHTML={{ __html: renderMath(b.tex, true) }} />;
    case "list": {
      const L = b.ordered ? "ol" : "ul";
      return (
        <L start={b.start}>
          {b.items.map((it, i) => (
            <li key={i}>
              <Blocks blocks={it} ctx={ctx} />
            </li>
          ))}
        </L>
      );
    }
    case "deflist":
      return (
        <dl>
          {b.items.map((it, i) => (
            <Fragment key={i}>
              <dt>
                <Inlines c={it.term} />
              </dt>
              <dd>
                <Blocks blocks={it.def} ctx={ctx} />
              </dd>
            </Fragment>
          ))}
        </dl>
      );
    case "callout":
      return (
        <aside className={`callout callout-${b.kind}`}>
          <p className="callout-title">{b.title ? <Inlines c={b.title} /> : CALLOUT_TITLE[b.kind]}</p>
          <Blocks blocks={b.c} ctx={ctx} />
        </aside>
      );
    case "example":
      return (
        <section className="example">
          <p className="example-title">
            <span>Worked example</span>
            {b.title && (
              <>
                {": "}
                <Inlines c={b.title} />
              </>
            )}
          </p>
          <Blocks blocks={b.c} ctx={ctx} />
          {b.solution && (
            <details className="solution">
              <summary>Show the solution</summary>
              <Blocks blocks={b.solution} ctx={ctx} />
            </details>
          )}
        </section>
      );
    case "quiz":
      return (
        <Quiz
          pastExam={b.pastExam}
          question={<Blocks blocks={b.question} ctx={ctx} />}
          choices={b.choices?.map((c) => ({ node: <Inlines c={c.c} />, label: spoken(c.c), correct: c.correct }))}
          answer={b.answer ? <Blocks blocks={b.answer} ctx={ctx} /> : undefined}
        />
      );
    case "figure":
      return (
        <figure className="lesson-figure" id={b.id}>
          {/* Figures are SVG or bitmap files of the course; sizes vary, so a plain img keeps their intrinsic size. */}
          <div className="lesson-figure-panels">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={figureSrc(b.src, ctx)} alt={b.alt} loading="lazy" style={b.width ? { width: `${Math.round(b.width * 100)}%` } : undefined} />
            {b.extra?.map((x, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={i} src={figureSrc(x.src, ctx)} alt="" loading="lazy" style={x.width ? { width: `${Math.round(x.width * 100)}%` } : undefined} />
            ))}
          </div>
          {(b.caption || b.number) && (
            <figcaption>
              {b.number && <strong>Figure {b.number}. </strong>}
              {b.caption && <Inlines c={b.caption} />}
            </figcaption>
          )}
        </figure>
      );
    case "table":
      return (
        <div className="lesson-table" id={b.id}>
          <table>
            {(b.caption || b.number) && (
              <caption>
                {b.number && <>Table {b.number}. </>}
                {b.caption && <Inlines c={b.caption} />}
              </caption>
            )}
            <thead>
              <tr>
                {b.head.map((h, i) => (
                  <th key={i} style={{ textAlign: alignOf(b.align?.[i]) }}>
                    <Inlines c={h} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j} style={{ textAlign: alignOf(b.align?.[j]) }}>
                      <Inlines c={c} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "interactive":
      return <Interactive name={b.component} props={b.props} caption={b.caption ? <Inlines c={b.caption} /> : undefined} />;
    case "tool":
      return (
        <p className="tool-link">
          <Link href={b.href}>{b.label}</Link>
        </p>
      );
    case "code":
      // Code in a language is there to be run; anything else is output.
      if (b.lang && b.lang !== "text")
        return (
          <CopyCode className={`lesson-code${b.lang === "sh" ? " wraps" : ""}`} label={b.v.trim().split("\n", 1)[0]}>
            {b.v}
          </CopyCode>
        );
      return (
        <pre className="lesson-code" tabIndex={0} role="region" aria-label={`Output: ${b.v.trim().split("\n", 1)[0].trim()}`}>
          <code>{b.v}</code>
        </pre>
      );
    case "quote":
      return (
        <blockquote>
          <Blocks blocks={b.c} ctx={ctx} />
        </blockquote>
      );
    case "footnotes":
      return (
        <section className="footnotes" aria-label="Footnotes">
          <ol>
            {b.items.map((it) => (
              <li key={it.n} id={`fn-${it.n}`} value={it.n}>
                <Blocks blocks={it.c} ctx={ctx} />
                <a href={`#fnref-${it.n}`} className="fn-back" aria-label={`Back to the text of footnote ${it.n}`}>
                  ↩
                </a>
              </li>
            ))}
          </ol>
        </section>
      );
    case "unconverted":
      return (
        <aside className="callout callout-warning">
          <p className="callout-title">Not converted: {b.note}</p>
          <details>
            <summary>Show the {b.format} source</summary>
            <pre className="lesson-code">
              <code>{b.source}</code>
            </pre>
          </details>
        </aside>
      );
  }
}

function alignOf(a: "l" | "c" | "r" | null | undefined): "left" | "center" | "right" | undefined {
  return a === "l" ? "left" : a === "c" ? "center" : a === "r" ? "right" : undefined;
}
