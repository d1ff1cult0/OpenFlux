import type { Metadata } from "next";
import Link from "next/link";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { LAST_SET, problemOf, setOf } from "@/learn/practice";
import { SUBJECTS, TOPICS, topicPath } from "@/learn/practiceTopics";
import { ProblemCard } from "@/learn/ProblemCard";
import { pageMetadata } from "@/site";

export const metadata: Metadata = pageMetadata("/learn/practice");

const COURSE = "/learn/power-flow-fundamentals";

export default async function PracticePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const set = setOf(query.set);
  const solved = query.solutions === "1";
  // All problems at once are a long page: who chose nothing yet starts with one subject. An address with only a set has always had all of them.
  const subject = query.set === undefined && query.subject === undefined ? SUBJECTS[0] : SUBJECTS.find((x) => x.id === query.subject);
  const problems = (subject ? [subject] : SUBJECTS).flatMap((x) => x.kinds).map((kind) => problemOf(kind, set));
  const next = subject && SUBJECTS[(SUBJECTS.indexOf(subject) + 1) % SUBJECTS.length];
  const address = (to: number, more = "") => `/learn/practice?${subject ? `subject=${subject.id}&` : ""}set=${to}${more}`;
  return (
    <>
      <PageData href="/learn/practice" type="LearningResource" learningResourceType="Practice problems" educationalLevel="Bachelor and master" />
      <PageHead
        title="Practice problems"
        lead={`${TOPICS.length} problems with other numbers in every set, from per unit and power flow to short circuits, stability and electricity prices. Check your answers, and open the worked solution when you are stuck.`}
      />
      <div className="content practice">
        <nav className="practice-kinds" aria-labelledby="kinds">
          <h2 id="kinds">One kind at a time</h2>
          <p>Each with the method, a worked example and four problems.</p>
          <div>
            {SUBJECTS.map((x) => (
              <section key={x.id} aria-labelledby={`subject-${x.id}`}>
                <h3 id={`subject-${x.id}`}>{x.title}</h3>
                <ul>
                  {x.kinds.map((kind) => (
                    <li key={kind}>
                      <Link href={topicPath(kind)}>{TOPICS.find((t) => t.id === kind)!.title}</Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </nav>
        <div className="practice-set">
          <h2>
            Set {set}
            {subject && `: ${subject.title.toLowerCase()}`}
            {solved && ", with solutions"}
          </h2>
          <Link className="btn primary" href={address((set % LAST_SET) + 1)} rel="nofollow">
            New numbers
          </Link>
          <form action="/learn/practice" key={`${set}${subject?.id}`}>
            <label htmlFor="subject">Subject</label>
            <select id="subject" name="subject" defaultValue={subject?.id ?? "all"}>
              <option value="all">All, {TOPICS.length} problems</option>
              {SUBJECTS.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.title}, {x.kinds.length}
                </option>
              ))}
            </select>
            <span>
              <label htmlFor="set">Set</label>
              <input id="set" name="set" type="number" min={1} max={LAST_SET} defaultValue={set} required />
              <button type="submit" className="btn">
                Open
              </button>
            </span>
          </form>
        </div>
        <p className="practice-note">
          A set has the same numbers for everybody, so its number is enough to work on it together. An answer counts as right within 1 %, or closer where the problem needs
          it.
        </p>
        <p className="practice-note">
          {solved ? (
            <>
              This page prints with all solutions. <Link href={address(set)} rel="nofollow">Without them</Link>, it is a worksheet.
            </>
          ) : (
            <>
              This page prints as a worksheet. For the answer key, print <Link href={address(set, "&solutions=1")} rel="nofollow">the set with its solutions</Link>.
            </>
          )}{" "}
          For a quiz, take the problems to <Link href="/teach#moodle">Moodle</Link>.
        </p>

        <ol className="problems" key={`${set}${solved}${subject?.id}`}>
          {problems.map((p, i) => (
            <ProblemCard key={p.id} id={p.id} problem={p} example={solved} heading={`${i + 1}. ${p.title}`}>
              <p className="problem-more">
                <Link href={topicPath(p.id)}>More of this kind</Link>
              </p>
            </ProblemCard>
          ))}
        </ol>
        <p className="print-only">openflux.eu{address(set)}: check your answers there, or take other numbers.</p>

        {next && (
          <p>
            Next subject: <Link href={`/learn/practice?subject=${next.id}&set=${set}`} rel="nofollow">{next.title}</Link>, or{" "}
            <Link href={`/learn/practice?set=${set}`} rel="nofollow">all {TOPICS.length} problems</Link> on one page.
          </p>
        )}
        <p>
          More to work on: <Link href={`${COURSE}/exercises`}>fourteen longer exercises with solutions</Link>, the <Link href={`${COURSE}/formulas`}>formula sheet</Link>, and{" "}
          <Link href="/engineer/newton-raphson">a load flow of your own with every step</Link>.
        </p>
      </div>
    </>
  );
}
