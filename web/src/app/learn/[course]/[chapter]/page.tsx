import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { StructuredData } from "@/components/StructuredData";
import { BookmarkButton, MarkReadButton, ReaderNav, ReadMark, VisitTracker } from "@/learn/reader";
import { PracticeFor } from "@/learn/PracticeFor";
import { Blocks, Inlines } from "@/learn/render";
import { pageTitle, REPO_URL, SITE_URL, TITLE_LENGTH } from "@/site";
import { findCourse, loadChapter } from "@/learn/store";

type Params = { params: Promise<{ course: string; chapter: string }> };

async function load(params: Params["params"]) {
  await connection();
  const { course: cid, chapter: chid } = await params;
  const course = findCourse(cid);
  const chapter = course && loadChapter(course, chid);
  return course && chapter ? { course, chapter } : null;
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const x = await load(params);
  if (!x) return { title: "Lesson not found" };
  const withCourse = `${x.chapter.title} | ${x.course.meta.title}`;
  return {
    title: pageTitle(withCourse.length <= TITLE_LENGTH ? withCourse : x.chapter.title),
    description: x.chapter.summary,
    alternates: { canonical: `/learn/${x.course.meta.id}/${x.chapter.id}` },
    robots: x.course.meta.visibility === "private" ? { index: false, follow: false } : undefined,
  };
}

export default async function ChapterPage({ params }: Params) {
  const x = await load(params);
  if (!x) notFound();
  const { course, chapter } = x;
  const m = course.meta;
  const i = m.chapters.findIndex((c) => c.id === chapter.id);
  const prev = m.chapters[i - 1];
  const next = m.chapters[i + 1];
  const url = `${SITE_URL}/learn/${m.id}/${chapter.id}`;

  const toc = (
    <nav aria-label="Chapters of this course">
      <p className="toc-course">
        <Link href={`/learn/${m.id}`}>{m.title}</Link>
      </p>
      <ol className="toc-chapters">
        {m.chapters.map((c, k) => (
          <li key={c.id}>
            {c.part && c.part !== m.chapters[k - 1]?.part && <span className="toc-part">{c.part}</span>}
            <Link href={`/learn/${m.id}/${c.id}`} aria-current={c.id === chapter.id ? "page" : undefined}>
              <span className="toc-num">{c.number ?? ""}</span>
              <span>{c.title}</span>
              <ReadMark course={m.id} chapter={c.id} />
            </Link>
            {c.id === chapter.id && chapter.sections.length > 0 && (
              <ol className="toc-sections">
                {chapter.sections
                  .filter((s) => s.level === 2)
                  .map((s) => (
                    <li key={s.id}>
                      <a href={`#${s.id}`} data-section={s.id}>
                        {s.number && <span className="toc-sec-num">{s.number}</span>}
                        <Inlines c={s.c} />
                      </a>
                    </li>
                  ))}
              </ol>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );

  return (
    <div className="reader">
      {m.visibility === "public" && (
        <StructuredData
          data={{
            "@graph": [
              {
                "@type": "BreadcrumbList",
                itemListElement: [
                  { name: "Learn", item: `${SITE_URL}/learn` },
                  { name: m.title, item: `${SITE_URL}/learn/${m.id}` },
                  { name: chapter.title, item: url },
                ].map((x, i) => ({ "@type": "ListItem", position: i + 1, ...x })),
              },
              {
                "@type": ["TechArticle", "LearningResource"],
                headline: chapter.title,
                description: chapter.summary,
                url,
                image: `${url}/opengraph-image`,
                dateModified: m.updated,
                inLanguage: "en",
                isAccessibleForFree: true,
                license: m.licence.url,
                author: m.authors.map((name) => ({ "@type": "Organization", name, url: SITE_URL })),
                isPartOf: { "@type": "Course", name: m.title, url: `${SITE_URL}/learn/${m.id}` },
              },
            ],
          }}
        />
      )}
      <VisitTracker course={m.id} chapter={chapter.id} />
      <ReaderNav sectionIds={chapter.sections.filter((s) => s.level === 2).map((s) => s.id)}>{toc}</ReaderNav>
      <article className="lesson" aria-labelledby="lesson-title">
        <header className="lesson-head">
          <p className="lesson-kicker">
            <Link href={`/learn/${m.id}`}>{m.title}</Link>
            {chapter.number !== null && `, chapter ${chapter.number}`}
          </p>
          <h1 id="lesson-title">{chapter.title}</h1>
          <div className="lesson-meta">
            <span>{chapter.minutes} min read</span>
            {chapter.notebook && <a href={`${REPO_URL.replace("https://github.com", "https://colab.research.google.com/github")}/blob/main/${chapter.notebook}`}>Run it in Google Colab</a>}
            <BookmarkButton course={m.id} chapter={chapter.id} />
          </div>
          {m.notice && <p className="course-notice">{m.notice}</p>}
          {chapter.status === "in-progress" && <p className="course-notice">This chapter is unfinished; sections may be missing.</p>}
        </header>

        <div className="lesson-body">
          <Blocks blocks={chapter.blocks} ctx={{ assetBase: `/learn/${m.id}/figures` }} />
        </div>

        <footer className="lesson-foot">
          <p className="lesson-practice">
            <PracticeFor href={`/learn/${m.id}/${chapter.id}`} />
          </p>
          <MarkReadButton course={m.id} chapter={chapter.id} />
          <nav className="lesson-pager" aria-label="Previous and next chapter">
            {prev ? (
              <Link href={`/learn/${m.id}/${prev.id}`} rel="prev">
                <span>Previous</span>
                {prev.title}
              </Link>
            ) : (
              <span />
            )}
            {next ? (
              <Link href={`/learn/${m.id}/${next.id}`} rel="next" className="next">
                <span>Next</span>
                {next.title}
              </Link>
            ) : (
              <Link href={`/learn/${m.id}`} className="next">
                <span>Done</span>
                Back to the course
              </Link>
            )}
          </nav>
          <p className="lesson-licence">
            {m.title} by {m.authors.join(", ")}.{" "}
            {m.licence.url ? <a href={m.licence.url}>{m.licence.name}</a> : m.licence.name}.
            {m.visibility === "public" && (
              <>
                {" "}
                <a href={`${REPO_URL}/blob/main/content/learn/${m.id}/chapters/${chapter.id}.md`}>Suggest a correction</a>.
              </>
            )}
          </p>
        </footer>
      </article>
    </div>
  );
}
