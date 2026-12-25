"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

/**
 * Reading state kept in this browser only (localStorage), never sent to a
 * server: chapters marked as read, bookmarked chapters, and the last chapter
 * opened per course.
 */

const KEY = "openflux.learn.v1";

interface LearnState {
  read: Record<string, string>;
  bookmarks: string[];
  last: Record<string, string>;
}

const EMPTY: LearnState = { read: {}, bookmarks: [], last: {} };
const listeners = new Set<() => void>();
let cache: { raw: string | null; state: LearnState } = { raw: null, state: EMPTY };

function snapshot(): LearnState {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return EMPTY;
  }
  if (raw !== cache.raw) {
    let state = EMPTY;
    try {
      const v = JSON.parse(raw ?? "null");
      if (v && typeof v === "object") state = { read: v.read ?? {}, bookmarks: Array.isArray(v.bookmarks) ? v.bookmarks : [], last: v.last ?? {} };
    } catch {
      // unreadable state starts over
    }
    cache = { raw, state };
  }
  return cache.state;
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => e.key === KEY && fn();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", onStorage);
  };
}

function update(f: (s: LearnState) => LearnState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(f(snapshot())));
  } catch {
    // storage full or blocked: progress is simply not kept
  }
  listeners.forEach((l) => l());
}

export function useLearnState(): LearnState {
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY);
}

const ref = (course: string, chapter: string) => `${course}/${chapter}`;

/** Records the chapter as the course's last visited one. Renders nothing. */
export function VisitTracker({ course, chapter }: { course: string; chapter: string }) {
  useEffect(() => {
    update((s) => ({ ...s, last: { ...s.last, [course]: chapter } }));
  }, [course, chapter]);
  return null;
}

export function BookmarkButton({ course, chapter }: { course: string; chapter: string }) {
  const s = useLearnState();
  const on = s.bookmarks.includes(ref(course, chapter));
  return (
    <button
      type="button"
      className="ghost reader-bookmark"
      aria-pressed={on}
      onClick={() => update((x) => ({ ...x, bookmarks: on ? x.bookmarks.filter((b) => b !== ref(course, chapter)) : [...x.bookmarks, ref(course, chapter)] }))}
    >
      <svg width="12" height="15" viewBox="0 0 12 15" aria-hidden="true">
        <path d="M1 1h10v13l-5-4-5 4z" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
      {on ? "Bookmarked" : "Bookmark"}
    </button>
  );
}

export function MarkReadButton({ course, chapter }: { course: string; chapter: string }) {
  const s = useLearnState();
  const done = !!s.read[ref(course, chapter)];
  return (
    <button
      type="button"
      className={done ? "reader-done" : "primary"}
      aria-pressed={done}
      onClick={() =>
        update((x) => {
          const read = { ...x.read };
          if (done) delete read[ref(course, chapter)];
          else read[ref(course, chapter)] = new Date().toISOString();
          return { ...x, read };
        })
      }
    >
      {done ? "Marked as read" : "Mark this chapter as read"}
    </button>
  );
}

/** A read mark next to a chapter in lists. */
export function ReadMark({ course, chapter }: { course: string; chapter: string }) {
  const s = useLearnState();
  if (!s.read[ref(course, chapter)]) return null;
  return (
    <span className="read-mark" title="Marked as read">
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M2 6.5l2.5 2.5L10 3.5" fill="none" stroke="currentColor" strokeWidth="2" />
      </svg>
      <span className="sr-only">read</span>
    </span>
  );
}

/** "Start" or "Continue" for a course, with the number of chapters read. */
/** `inOrder`: the chapters follow on each other. If not, there is nothing to say before one is read. */
export function CourseProgress({ course, chapters, inOrder }: { course: string; chapters: { id: string; title: string }[]; inOrder: boolean }) {
  const s = useLearnState();
  const done = chapters.filter((c) => s.read[ref(course, c.id)]).length;
  const last = chapters.find((c) => c.id === s.last[course]);
  if (!inOrder && !last) return null;
  const next = last ?? chapters.find((c) => !s.read[ref(course, c.id)]) ?? chapters[0];
  return (
    <div className="course-progress">
      <Link className="btn primary" href={`/learn/${course}/${next.id}`}>
        {last ? `Continue: ${last.title}` : done ? `Continue with ${next.title}` : "Start reading"}
      </Link>
      <span className="course-progress-count">
        {done} of {chapters.length} chapters read
      </span>
    </div>
  );
}

/** Bookmarked chapters across courses, resolved against the catalogue the server passes in. */
export function Bookmarks({ catalogue }: { catalogue: Record<string, { course: string; title: string }> }) {
  const s = useLearnState();
  const items = s.bookmarks.filter((b) => catalogue[b]);
  if (!items.length) return null;
  return (
    <section className="learn-bookmarks" aria-labelledby="bookmarks-h">
      <h2 id="bookmarks-h">Your bookmarks</h2>
      <ul>
        {items.map((b) => (
          <li key={b}>
            <Link href={`/learn/${b}`}>{catalogue[b].title}</Link> <span className="muted">in {catalogue[b].course}</span>
          </li>
        ))}
      </ul>
      <p className="muted small">Bookmarks and reading progress are stored in this browser only.</p>
    </section>
  );
}

/**
 * Chapter contents. On wide screens the list is a sticky column beside the
 * text; on narrow screens a button opens it in a modal drawer. The section of
 * the chapter currently in view is marked with aria-current="location".
 */
export function ReaderNav({ children, sectionIds }: { children: ReactNode; sectionIds: string[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    const els = sectionIds.map((id) => document.getElementById(id)).filter((e): e is HTMLElement => !!e);
    if (!els.length) return;
    const onScroll = () => {
      let cur: string | null = null;
      for (const el of els) if (el.getBoundingClientRect().top < 140) cur = el.id;
      setActive(cur);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [sectionIds]);

  // Equations wider than the column scroll sideways; make exactly those reachable by keyboard.
  useEffect(() => {
    const mark = () => {
      for (const el of document.querySelectorAll<HTMLElement>(".lesson-body .math-display")) {
        if (el.scrollWidth > el.clientWidth + 3) {
          el.tabIndex = 0;
          el.setAttribute("role", "group");
          el.setAttribute("aria-label", "Wide equation; scroll sideways to read it");
        } else if (el.getAttribute("role") === "group") {
          el.removeAttribute("tabindex");
          el.removeAttribute("role");
          el.removeAttribute("aria-label");
        }
      }
    };
    mark();
    window.addEventListener("resize", mark);
    return () => window.removeEventListener("resize", mark);
  }, []);

  useEffect(() => {
    for (const root of document.querySelectorAll(".reader-toc")) {
      for (const a of root.querySelectorAll<HTMLAnchorElement>("a[data-section]")) {
        if (a.dataset.section === active) a.setAttribute("aria-current", "location");
        else a.removeAttribute("aria-current");
      }
    }
  }, [active]);

  return (
    <>
      <div className="reader-toc reader-toc-side">{children}</div>
      <button type="button" className="reader-toc-button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 4h12M2 8h9M2 12h11" stroke="currentColor" strokeWidth="1.6" />
        </svg>
        Contents
      </button>
      <dialog
        ref={dialog}
        className="drawer reader-drawer"
        aria-label="Course contents"
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
          // Following a link inside the drawer closes it.
          else if ((e.target as HTMLElement).closest("a")) e.currentTarget.close();
        }}
      >
        <div className="drawer-head">
          <strong>Contents</strong>
          <button type="button" className="ghost" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
        <div className="reader-toc">{children}</div>
      </dialog>
    </>
  );
}
