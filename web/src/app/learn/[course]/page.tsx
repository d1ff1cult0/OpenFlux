import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Fragment } from "react";
import { StructuredData } from "@/components/StructuredData";
import { Collection } from "@/learn/Collection";
import { partsOf } from "@/learn/model";
import { CourseProgress, ReadMark } from "@/learn/reader";
import { chapterMinutes, findCourse, subjects } from "@/learn/store";
import { SITE_URL } from "@/site";

type Params = { params: Promise<{ course: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  await connection();
  const course = findCourse((await params).course);
  if (!course) return { title: "Course not found" };
  return {
    title: course.meta.title,
    description: course.meta.summary,
    alternates: { canonical: `/learn/${course.meta.id}` },
    robots: course.meta.visibility === "private" ? { index: false, follow: false } : undefined,
  };
}

export default async function CoursePage({ params }: Params) {
  await connection();
  const course = findCourse((await params).course);
  if (!course) notFound();
  const m = course.meta;
  const subject = subjects().find((s) => s.id === m.subject);
  const minutes = chapterMinutes(course);
  const parts = partsOf(m.chapters);
  /** A collection to pick from, not a course to follow. */
  const loose = m.chapters.length > 12 && parts.length > 1;
  const anchor = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-");

  return (
    <div className="course-page">
      {m.visibility === "public" && (
        <StructuredData
          data={{
            "@type": "Course",
            name: m.title,
            description: m.summary,
            url: `${SITE_URL}/learn/${m.id}`,
            provider: { "@type": "Organization", name: "OpenFlux", url: SITE_URL },
            license: m.licence.url,
            dateModified: m.updated,
            inLanguage: "en",
            isAccessibleForFree: true,
            offers: { "@type": "Offer", price: 0, priceCurrency: "EUR", category: "Free" },
            hasPart: m.chapters.map((c) => ({ "@type": "LearningResource", name: c.title, description: c.summary, url: `${SITE_URL}/learn/${m.id}/${c.id}` })),
          }}
        />
      )}
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link href="/learn">Learn</Link>
        {subject && <span>{subject.title}</span>}
      </nav>
      <header className="course-head">
        <h1>{m.title}</h1>
        <p className="course-summary">{m.summary}</p>
        {m.notice && <p className="course-notice">{m.notice}</p>}
        <CourseProgress course={m.id} chapters={m.chapters.map((c) => ({ id: c.id, title: c.title }))} inOrder={!loose} />
      </header>

      <div className={loose ? "course-body loose" : "course-body"}>
        <section aria-labelledby="chapters-h">
          <h2 id="chapters-h" className={m.chapters.some((c) => c.part) ? "sr-only" : undefined}>
            Chapters
          </h2>
          {loose && (
            <Collection
              course={m.id}
              parts={parts.map((part) => ({
                title: part.title ?? "Other",
                anchor: anchor(part.title ?? "Other"),
                chapters: part.chapters.map((c) => ({ id: c.id, title: c.title, summary: c.summary, minutes: minutes[c.id], notebook: !!c.notebook })),
              }))}
            />
          )}
          {!loose && parts.map((part) => (
            <Fragment key={part.chapters[0].id}>
              {part.title && <h2 className="chapter-part" id={anchor(part.title)}>{part.title}</h2>}
              <ol className="chapter-list" aria-label={part.title}>
                {part.chapters.map((c) => (
                  <li key={c.id}>
                    <span className="chapter-num" aria-hidden="true">
                      {c.number ?? ""}
                    </span>
                    <div>
                      <h3>
                        <Link href={`/learn/${m.id}/${c.id}`}>{c.title}</Link>
                        <ReadMark course={m.id} chapter={c.id} />
                      </h3>
                      {c.summary && <p>{c.summary}</p>}
                      <p className="chapter-meta">
                        {minutes[c.id] ? `${minutes[c.id]} min read` : "Not yet available"}
                        {c.status === "in-progress" && ", unfinished"}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </Fragment>
          ))}
        </section>
        <aside className="course-aside" aria-label="About this course">
          <dl>
            {m.level && (
              <>
                <dt>Level</dt>
                <dd>{m.level}</dd>
              </>
            )}
            <dt>{m.authors.length > 1 ? "Authors" : "Author"}</dt>
            <dd>{m.authors.join(", ")}</dd>
            <dt>Licence</dt>
            <dd>{m.licence.url ? <a href={m.licence.url}>{m.licence.name}</a> : m.licence.name}</dd>
            {m.updated && (
              <>
                <dt>Updated</dt>
                <dd>{m.updated}</dd>
              </>
            )}
          </dl>
          {m.related && m.related.length > 0 && (
            <>
              <h2>Use it in the tools</h2>
              <ul>
                {m.related.map((r) => (
                  <li key={r.href}>
                    <Link href={r.href}>{r.label}</Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
