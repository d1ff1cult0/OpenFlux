"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { ReadMark } from "./reader";

export interface CollectionPart {
  title: string;
  anchor: string;
  chapters: { id: string; title: string; summary?: string; minutes?: number; notebook: boolean }[];
}

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ");

/** Chapters to pick from, in no order to follow: by subject, with a field to find one by the words in its title and summary. */
export function Collection({ course, parts }: { course: string; parts: CollectionPart[] }) {
  const id = useId();
  const [query, setQuery] = useState("");
  const words = plain(query).split(" ").filter(Boolean);
  const shown = parts
    .map((part) => ({
      ...part,
      chapters: part.chapters.filter((c) => {
        const text = plain(`${part.title} ${c.title} ${c.summary ?? ""}`);
        return words.every((w) => text.includes(w));
      }),
    }))
    .filter((part) => part.chapters.length);
  const count = shown.reduce((n, part) => n + part.chapters.length, 0);
  return (
    <>
      <div className="collection-find">
        <label htmlFor={id}>Find a guide</label>
        <input id={id} type="search" autoComplete="off" spellCheck={false} placeholder="Gauss-Seidel, pandapower, prices" value={query} onChange={(e) => setQuery(e.target.value)} />
        <span role="status">{words.length ? (count ? `${count} of ${parts.reduce((n, p) => n + p.chapters.length, 0)}` : "No guide has these words") : ""}</span>
      </div>
      <nav className="part-links" aria-label="Parts">
        {shown.map((part) => (
          <a key={part.title} href={`#${part.anchor}`}>
            {part.title} <span>({part.chapters.length})</span>
          </a>
        ))}
      </nav>
      {shown.map((part) => (
        <section key={part.title} aria-labelledby={part.anchor}>
          <h2 className="chapter-part" id={part.anchor}>
            {part.title}
          </h2>
          <ul className="collection">
            {part.chapters.map((c) => (
              <li key={c.id}>
                <h3>
                  <Link href={`/learn/${course}/${c.id}`}>{c.title}</Link>
                  <ReadMark course={course} chapter={c.id} />
                </h3>
                {c.summary && <p>{c.summary}</p>}
                <p className="chapter-meta">
                  {c.minutes ? `${c.minutes} min read` : "Not yet available"}
                  {c.notebook && ", with a notebook"}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
