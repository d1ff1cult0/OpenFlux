import Link from "next/link";
import { Fragment } from "react";
import { Answers } from "./Answers";
import { TeX } from "./math";
import { lessonOf, type Problem } from "./practice";

/** A formula with at most this much LaTeX fits on a line of a phone. */
const SHORT = 20;

/** A paragraph with formulas between $ and $$. */
export function Text({ children }: { children: string }) {
  return children.split(/(\$\$[^$]+\$\$)/).map((block, i) => {
    if (block.startsWith("$$")) return <TeX key={i} math={block.slice(2, -2)} display />;
    if (!block.trim()) return null;
    const parts = block.split("$");
    /** What follows a short formula without a space, such as a comma or "/km", stays on its line. */
    const tied = (k: number) => (k % 2 && parts[k].length <= SHORT ? /^\S*/.exec(parts[k + 1] ?? "")![0] : "");
    return (
      <p key={i}>
        {parts.map((part, k) =>
          k % 2 === 0 ? (
            <Fragment key={k}>{k ? part.slice(tied(k - 1).length) : part}</Fragment>
          ) : tied(k) ? (
            <span key={k} className="nowrap">
              <TeX math={part} />
              {tied(k)}
            </span>
          ) : (
            <TeX key={k} math={part} />
          ),
        )}
      </p>
    );
  });
}

/** A problem with fields for its answers and the worked solution; `example` shows the solution at once, without the fields. */
export function ProblemCard({ problem: p, heading, id, example = false, children }: { problem: Problem; heading: string; id: string; example?: boolean; children?: React.ReactNode }) {
  const lesson = lessonOf(p.chapter);
  const solution = p.solution.map((t) => <Text key={t}>{t}</Text>);
  return (
    <li id={id} className="problem">
      <h3>{heading}</h3>
      {p.text.map((t) => (
        <Text key={t}>{t}</Text>
      ))}
      {example ? (
        <>
          <p>
            <b>Asked:</b> {p.ask.map((a) => a.label).join("; ")}.
          </p>
          <h4>Solution</h4>
          {solution}
        </>
      ) : (
        <>
          <Answers ask={p.ask.map(({ label, unit, value, tolerance, traps }) => ({ label, unit, value, tolerance, traps }))} />
          <details className="solution">
            <summary>Worked solution</summary>
            {solution}
            <p>
              <Link href={lesson.href}>The {lesson.kind} that explains this</Link>
            </p>
          </details>
        </>
      )}
      {children}
    </li>
  );
}
