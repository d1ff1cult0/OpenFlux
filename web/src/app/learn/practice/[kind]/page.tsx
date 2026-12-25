import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { breadcrumbs } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { StructuredData } from "@/components/StructuredData";
import { LAST_SET, lessonOf, problemOf, setOf } from "@/learn/practice";
import { TOPICS, topicPath } from "@/learn/practiceTopics";
import { ProblemCard, Text } from "@/learn/ProblemCard";
import { pageTitle, SITE_URL } from "@/site";

type Props = { params: Promise<{ kind: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Problems on a page; the first is worked out. */
const COUNT = 5;
const topicOf = async (params: Props["params"]) => {
  const { kind } = await params;
  return TOPICS.find((t) => t.id === kind);
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const topic = await topicOf(params);
  if (!topic) return { title: "Page not found" };
  return { title: pageTitle(topic.search), description: `${topic.summary} With a worked example, new numbers every time, and answers that are checked.`, alternates: { canonical: topicPath(topic.id) } };
}

export default async function PracticeTopicPage({ params, searchParams }: Props) {
  const topic = await topicOf(params);
  if (!topic) notFound();
  const start = setOf((await searchParams).set);
  const after = (k: number) => ((start - 1 + k) % LAST_SET) + 1;
  const problems = Array.from({ length: COUNT }, (_, k) => ({ set: after(k), problem: problemOf(topic.id, after(k)) }));
  const lesson = lessonOf(problems[0].problem.chapter);
  const k = TOPICS.indexOf(topic);
  const [before, next] = [TOPICS[k - 1], TOPICS[k + 1]];
  const path = topicPath(topic.id);
  return (
    <>
      <StructuredData
        data={{
          "@graph": [
            breadcrumbs({ name: "Learn", path: "/learn" }, { name: "Practice", path: "/learn/practice" }, { name: topic.title, path }),
            { "@type": "LearningResource", name: topic.search, description: topic.summary, url: `${SITE_URL}${path}`, inLanguage: "en", isAccessibleForFree: true, learningResourceType: "Practice problems", educationalLevel: "Bachelor and master" },
          ],
        }}
      />
      <PageHead title={`Practice: ${topic.title.replace(/^(?!DC|Newton)./, (c) => c.toLowerCase())}`} lead={topic.summary} />
      <div className="content practice">
        <section className="practice-method" aria-labelledby="method">
          <h2 id="method">How to solve it</h2>
          {topic.method.map((t) => (
            <Text key={t}>{t}</Text>
          ))}
          <p>
            <Link href={lesson.href}>The {lesson.kind} that explains this</Link>
            {topic.tool && topic.tool.href !== lesson.href && (
              <>
                {" · "}
                <Link href={topic.tool.href}>{topic.tool.label}</Link>
              </>
            )}
          </p>
        </section>
        <div className="practice-set">
          <h2>Problems</h2>
          <Link className="btn primary" href={`${path}?set=${after(COUNT)}`} rel="nofollow">
            New numbers
          </Link>
        </div>
        <ol className="problems" key={start}>
          {problems.map(({ set, problem }, i) => (
            <ProblemCard key={set} id={`set-${set}`} problem={problem} example={i === 0} heading={i === 0 ? `Worked example (set ${set})` : `Problem ${i} (set ${set})`} />
          ))}
        </ol>
        <nav className="practice-next" aria-label="Other problems">
          {before && <Link href={topicPath(before.id)}>← {before.title}</Link>}
          <Link href="/learn/practice">All kinds</Link>
          {next && <Link href={topicPath(next.id)}>{next.title} →</Link>}
        </nav>
      </div>
    </>
  );
}
