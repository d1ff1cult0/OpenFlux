"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { near, prepare, search, type Entry, type Hit, type Index } from "@/search/match";

const IDEAS = ["load flow", "short circuit", "N-1", "PSS/E", "day-ahead prices", "IEEE 14-bus"];

const addressOf = ({ entry, section }: Hit) => (section ? `${entry.href}#${section[1]}` : entry.href);

export function SiteSearch() {
  const id = useId();
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const asked = useRef(false);
  const [index, setIndex] = useState<Index | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const { hits, partly } = useMemo(() => {
    const all = index ? search(index, query) : [];
    return all.length || !index ? { hits: all, partly: false } : { hits: near(index, query), partly: true };
  }, [index, query]);

  const open = () => {
    if (!dialog.current || dialog.current.open) return;
    dialog.current.showModal();
    field.current?.select();
    if (asked.current) return;
    asked.current = true;
    fetch("/search.json")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((entries: Entry[]) => {
        setIndex(prepare(entries));
        setFailed(false);
      })
      .catch(() => {
        asked.current = false;
        setFailed(true);
      });
  };
  const close = () => dialog.current?.close();

  useEffect(() => {
    const press = (e: globalThis.KeyboardEvent) => {
      // Not a single character: a voice command or a slip of the hand would set it off (WCAG 2.1.4).
      const k = e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey;
      // Another dialog that is open keeps the keyboard.
      if (!k || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      open();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);

  /** Up and down go through the field and the results. */
  const move = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const stops = [field.current!, ...(list.current?.querySelectorAll("a") ?? [])];
    const to = stops.indexOf(document.activeElement as HTMLInputElement) + (e.key === "ArrowDown" ? 1 : -1);
    e.preventDefault();
    stops[Math.max(0, Math.min(stops.length - 1, to))].focus();
  };

  return (
    <>
      <button type="button" className="search-button" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" onClick={open}>
        <svg width="17" height="17" viewBox="0 0 17 17" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7">
          <circle cx="7" cy="7" r="5" />
          <path d="M11 11l4.5 4.5" strokeLinecap="round" />
        </svg>
        <span>Search</span>
        <kbd aria-hidden="true">Ctrl K</kbd>
      </button>
      <dialog
        ref={dialog}
        className="search-dialog"
        aria-label="Search this site"
        onKeyDown={move}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
      >
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            if (!hits.length) return;
            close();
            router.push(addressOf(hits[0]));
          }}
        >
          <label className="sr-only" htmlFor={`${id}q`}>
            Search this site
          </label>
          <input id={`${id}q`} ref={field} type="search" autoComplete="off" spellCheck={false} placeholder="Tools, guides, networks" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button type="button" className="ghost" onClick={close}>
            Close
          </button>
        </form>
        <p className={query.trim() && index && (partly || !hits.length) ? "search-none" : "sr-only"} role="status">
          {query.trim() && index ? (partly && hits.length ? "No page has all these words. These have some of them:" : hits.length ? `${hits.length} ${hits.length === 1 ? "result" : "results"}` : `Nothing found for “${query.trim()}”. Try fewer or other words.`) : ""}
        </p>
        {failed && <p className="search-none">The search could not be loaded. Close this and try again.</p>}
        {!query.trim() && (
          <p className="search-ideas">
            Try{" "}
            {IDEAS.map((idea) => (
              <button
                key={idea}
                type="button"
                onClick={() => {
                  setQuery(idea);
                  field.current?.focus();
                }}
              >
                {idea}
              </button>
            ))}
          </p>
        )}
        {hits.length > 0 && (
          <ol className="search-hits" ref={list}>
            {hits.map((hit) => (
              <li key={hit.entry.href}>
                <Link href={addressOf(hit)} onClick={close} prefetch={false}>
                  <span className="search-title">{hit.entry.title}</span>
                  <span className="search-kind">{hit.entry.kind}</span>
                  <span className="search-about">{hit.section ? hit.section[0] : hit.entry.text}</span>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </dialog>
    </>
  );
}
