import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Bookmarks } from "@/learn/reader";
import { pageMetadata, REPO_URL } from "@/site";
import { anchor, partsOf } from "@/learn/model";
import { SUBJECTS, TOPICS } from "@/learn/practiceTopics";
import { chapterMinutes, listCourses, subjects } from "@/learn/store";

export const metadata: Metadata = {
  ...pageMetadata("/learn"),
  description: "Courses on energy systems with live equations, worked examples, self-tests and networks solved by the OpenFlux engine.",
};

/** Guides shown of each part; the rest is on the page of the guides. */
const SHOWN = 5;
/** A title inside a sentence: "Load flow" as "load flow", but "Y-bus" and "DC power flow" as they are. */
const inSentence = (title: string) => (/^[A-Z][a-z]/.test(title) && !title.startsWith("Newton") ? title[0].toLowerCase() + title.slice(1) : title);

export default async function LearnPage() {
  await connection();
  const courses = listCourses();
  const subs = subjects();
  const catalogue: Record<string, { course: string; title: string }> = {};
  for (const c of courses) for (const ch of c.meta.chapters) catalogue[`${c.meta.id}/${ch.id}`] = { course: c.meta.title, title: ch.title };
  const open = courses.filter((c) => c.meta.visibility === "public");
  const priv = courses.filter((c) => c.meta.visibility === "private");

  return (
    <div className="learn-index">
      <header className="learn-head">
        <h1>Learn</h1>
        <p>
          Courses on how energy systems work. Worked examples show every step, and the figures compute: the phasors follow the sliders, and the networks are solved by
          the same engine as the grid workbench.
        </p>
        <p>
          Exam coming up? The <Link href="/learn/practice">practice problems</Link> have new numbers every time, and the <Link href="/engineer/calculators">calculators</Link> show the steps for yours.
        </p>
      </header>

      <Bookmarks catalogue={catalogue} />

      {subs.map((s) => {
        const list = open.filter((c) => c.meta.subject === s.id);
        if (!list.length) return null;
        return (
          <section key={s.id} className="learn-subject" aria-labelledby={`subject-${s.id}`}>
            <div className="learn-subject-head">
              <h2 id={`subject-${s.id}`}>{s.title}</h2>
              <p>{s.summary}</p>
            </div>
            <ul className="course-list">
              {list.map((c) => {
                const mins = Object.values(chapterMinutes(c)).reduce((a, b) => a + b, 0);
                return (
                  <li key={c.meta.id}>
                    <h3>
                      <Link href={`/learn/${c.meta.id}`}>{c.meta.title}</Link>
                    </h3>
                    <p>{c.meta.summary}</p>
                    <p className="course-meta">
                      {c.meta.chapters.length} {c.meta.id === "guides" ? "guides" : "chapters"}, about {mins} minutes of reading. {c.meta.level} {c.meta.licence.name}.
                    </p>
                    {c.meta.chapters.some((ch) => ch.part) ? (
                      <div className="course-parts">
                        {partsOf(c.meta.chapters).map((part) => (
                          <section key={part.chapters[0].id}>
                            <h4>{part.title}</h4>
                            <ul>
                              {part.chapters.slice(0, SHOWN).map((ch) => (
                                <li key={ch.id}>
                                  <Link href={`/learn/${c.meta.id}/${ch.id}`}>{ch.title}</Link>
                                </li>
                              ))}
                            </ul>
                            {part.title && part.chapters.length > SHOWN && (
                              <Link className="course-more" href={`/learn/${c.meta.id}#${anchor(part.title)}`}>
                                All {part.chapters.length} on {inSentence(part.title)}
                              </Link>
                            )}
                          </section>
                        ))}
                      </div>
                    ) : (
                      <ol className="course-chapters">
                        {c.meta.chapters.map((ch) => (
                          <li key={ch.id}>
                            <Link href={`/learn/${c.meta.id}/${ch.id}`}>{ch.title}</Link>
                            {ch.summary && <p>{ch.summary}</p>}
                          </li>
                        ))}
                      </ol>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      <section className="learn-subject" aria-labelledby="practice-h">
        <div className="learn-subject-head">
          <h2 id="practice-h">Practice</h2>
          <p>Problems with new numbers every time, a check of your answer and a worked solution.</p>
        </div>
        <ul className="learn-practice">
          {SUBJECTS.map((x) => (
            <li key={x.id}>
              <Link href={`/learn/practice?subject=${x.id}`}>{x.title}</Link>
              <p>{x.kinds.map((kind, i) => (i ? inSentence(TOPICS.find((t) => t.id === kind)!.title) : TOPICS.find((t) => t.id === kind)!.title)).join(", ")}</p>
            </li>
          ))}
        </ul>
      </section>

      {priv.length > 0 && (
        <section className="learn-subject learn-private" aria-labelledby="private-h">
          <div className="learn-subject-head">
            <h2 id="private-h">Personal study notes</h2>
            <p>
              Notes that are available on this deployment only. They are personal study material, not official course publications, and they are not part of OpenFlux&apos;s
              open content.
            </p>
          </div>
          <ul className="course-list">
            {priv.map((c) => (
              <li key={c.meta.id}>
                <h3>
                  <Link href={`/learn/${c.meta.id}`}>{c.meta.title}</Link>
                </h3>
                <p>{c.meta.summary}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="learn-contribute" aria-labelledby="contribute-h">
        <h2 id="contribute-h">More courses</h2>
        <p>
          Courses are Markdown files with equations and interactive figures, kept in the repository under <code>content/learn</code> and
          licensed CC BY 4.0, so anyone can correct or extend them.{" "}
          <a href={`${REPO_URL}/tree/main/content/learn`}>See how a course is written</a>.
        </p>
      </section>
    </div>
  );
}
