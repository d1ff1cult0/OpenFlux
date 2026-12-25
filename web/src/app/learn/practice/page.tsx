import type { Metadata } from "next";
import Link from "next/link";
import { Fragment } from "react";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { Answers } from "@/learn/Answers";
import { TeX } from "@/learn/math";
import { LAST_SET, lessonOf, practiceSet, setOf } from "@/learn/practice";
import { pageMetadata } from "@/site";

export const metadata: Metadata = pageMetadata("/learn/practice");

const COURSE = "/learn/power-flow-fundamentals";

/** A paragraph with formulas between $ and $$. */
function Text({ children }: { children: string }) {
  return children.split(/(\$\$[^$]+\$\$)/).map((block, i) => {
    if (block.startsWith("$$")) return <TeX key={i} math={block.slice(2, -2)} display />;
    if (!block.trim()) return null;
    return <p key={i}>{block.split("$").map((part, k) => (k % 2 ? <TeX key={k} math={part} /> : <Fragment key={k}>{part}</Fragment>))}</p>;
  });
}

export default async function PracticePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const set = setOf((await searchParams).set);
  const problems = practiceSet(set);
  return (
    <>
      <PageData href="/learn/practice" type="LearningResource" learningResourceType="Practice problems" educationalLevel="Bachelor and master" />
      <PageHead
        title="Practice problems"
        lead="Fourteen problems with other numbers in every set, from per unit and power flow to short circuits, stability and economic dispatch. Check your answers, and open the worked solution when you are stuck."
      />
      <div className="content practice">
        <div className="practice-set">
          <h2>Set {set}</h2>
          <Link className="btn primary" href={`/learn/practice?set=${(set % LAST_SET) + 1}`} rel="nofollow">
            New numbers
          </Link>
          <form action="/learn/practice">
            <label htmlFor="set">Go to set</label>
            <input key={set} id="set" name="set" type="number" min={1} max={LAST_SET} defaultValue={set} required />
            <button type="submit" className="btn">
              Open
            </button>
          </form>
        </div>
        <p className="practice-note">
          A set has the same numbers for everybody, so its number is enough to work on it together. An answer counts as right within 1 %, or closer where the problem needs
          it. The page prints as a worksheet without the solutions.
        </p>

        <ol className="problems" key={set}>
          {problems.map((p, i) => (
            <li key={p.id} id={p.id} className="problem">
              <h3>
                {i + 1}. {p.title}
              </h3>
              {p.text.map((t) => (
                <Text key={t}>{t}</Text>
              ))}
              <Answers ask={p.ask.map(({ label, unit, value, tolerance, traps }) => ({ label, unit, value, tolerance, traps }))} />
              <details className="solution">
                <summary>Worked solution</summary>
                {p.solution.map((t) => (
                  <Text key={t}>{t}</Text>
                ))}
                <p>
                  <Link href={lessonOf(p.chapter).href}>The {lessonOf(p.chapter).kind} that explains this</Link>
                </p>
              </details>
            </li>
          ))}
        </ol>

        <p>
          More to work on: <Link href={`${COURSE}/exercises`}>fourteen longer exercises with solutions</Link>, the <Link href={`${COURSE}/formulas`}>formula sheet</Link>, and{" "}
          <Link href="/engineer/newton-raphson">a load flow of your own with every step</Link>.
        </p>
      </div>
    </>
  );
}
