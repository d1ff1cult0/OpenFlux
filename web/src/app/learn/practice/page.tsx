import type { Metadata } from "next";
import Link from "next/link";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { LAST_SET, practiceSet, setOf } from "@/learn/practice";
import { TOPICS, topicPath } from "@/learn/practiceTopics";
import { ProblemCard } from "@/learn/ProblemCard";
import { pageMetadata } from "@/site";

export const metadata: Metadata = pageMetadata("/learn/practice");

const COURSE = "/learn/power-flow-fundamentals";

export default async function PracticePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const set = setOf(query.set);
  const solved = query.solutions === "1";
  const problems = practiceSet(set);
  return (
    <>
      <PageData href="/learn/practice" type="LearningResource" learningResourceType="Practice problems" educationalLevel="Bachelor and master" />
      <PageHead
        title="Practice problems"
        lead={`${problems.length} problems with other numbers in every set, from per unit and power flow to short circuits, stability and electricity prices. Check your answers, and open the worked solution when you are stuck.`}
      />
      <div className="content practice">
        <nav className="practice-kinds" aria-labelledby="kinds">
          <h2 id="kinds">One kind at a time</h2>
          <p>Each with the method, a worked example and four problems.</p>
          <ul>
            {TOPICS.map((topic) => (
              <li key={topic.id}>
                <Link href={topicPath(topic.id)}>{topic.title}</Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="practice-set">
          <h2>
            Set {set}
            {solved && ", with solutions"}
          </h2>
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
          it.
        </p>
        <p className="practice-note">
          {solved ? (
            <>
              This page prints with all solutions. <Link href={`/learn/practice?set=${set}`} rel="nofollow">Without them</Link>, it is a worksheet.
            </>
          ) : (
            <>
              This page prints as a worksheet. For the answer key, print <Link href={`/learn/practice?set=${set}&solutions=1`} rel="nofollow">the set with its solutions</Link>.
            </>
          )}{" "}
          For a quiz, take the problems to <Link href="/teach#moodle">Moodle</Link>.
        </p>

        <ol className="problems" key={`${set}${solved}`}>
          {problems.map((p, i) => (
            <ProblemCard key={p.id} id={p.id} problem={p} example={solved} heading={`${i + 1}. ${p.title}`}>
              <p className="problem-more">
                <Link href={topicPath(p.id)}>More of this kind</Link>
              </p>
            </ProblemCard>
          ))}
        </ol>
        <p className="print-only">openflux.eu/learn/practice?set={set}: check your answers there, or take other numbers.</p>

        <p>
          More to work on: <Link href={`${COURSE}/exercises`}>fourteen longer exercises with solutions</Link>, the <Link href={`${COURSE}/formulas`}>formula sheet</Link>, and{" "}
          <Link href="/engineer/newton-raphson">a load flow of your own with every step</Link>.
        </p>
      </div>
    </>
  );
}
