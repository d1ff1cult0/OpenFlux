"use client";

import { englishPath } from "@/platform/priceLang";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { SiteSearch } from "./SiteSearch";
import { PILLARS, PYTHON, REPO_URL, isAppPage, pillarOf } from "@/site";

/** The OpenFlux mark: three buses joined by branches, the smallest meshed network; one bus is the slack. */
export function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" aria-hidden="true" className="mark">
      <path d="M5 16.5L11 5L17 16.5Z" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <rect x="2.5" y="14" width="5" height="5" fill="var(--signal)" stroke="currentColor" strokeWidth="1.4" />
      <rect x="8.5" y="2.5" width="5" height="5" fill="currentColor" />
      <rect x="14.5" y="14" width="5" height="5" fill="currentColor" />
    </svg>
  );
}

function GitHubIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

function MenuDrawer({ path }: { path: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  // Close the drawer after navigation.
  useEffect(() => {
    dialog.current?.close();
  }, [path]);
  return (
    <>
      <button type="button" className="menu-button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <path d="M2 4.5h14M2 9h14M2 13.5h14" stroke="currentColor" strokeWidth="1.6" />
        </svg>
        Menu
      </button>
      <dialog
        ref={dialog}
        className="drawer"
        aria-label="Site navigation"
        onClick={(e) => {
          // A click on the backdrop (the dialog element itself) closes it.
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <div className="drawer-head">
          <Link href="/" className="brand">
            <Mark />
            <span className="brand-name">OpenFlux</span>
            <span className="sr-only">, home</span>
          </Link>
          <button type="button" className="ghost" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
        <nav aria-label="All sections">
          {PILLARS.map((p) => (
            <section key={p.id} className="drawer-pillar">
              <h2>
                <Link href={p.href} aria-current={path === p.href ? "page" : undefined}>
                  {p.label}
                </Link>
              </h2>
              <p>{p.tagline}</p>
              <ul>
                {p.items
                  .filter((it) => it.href !== p.href)
                  .map((it) => (
                    <li key={it.href}>
                      <Link href={it.href} aria-current={path === it.href ? "page" : undefined}>
                        {it.label}
                      </Link>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
          <ul className="drawer-extra">
            <li>
              <a href={REPO_URL}>Source code on GitHub</a>
            </li>
            <li>
              <Link href="/about">About</Link>
            </li>
          </ul>
        </nav>
      </dialog>
    </>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const path = englishPath(usePathname());
  const pillar = pillarOf(path);
  const app = isAppPage(path);
  const subnavItems = useRef<HTMLDivElement>(null);
  // On a phone the row scrolls: bring the page you are on into view.
  useEffect(() => {
    const row = subnavItems.current;
    const here = row?.querySelector<HTMLElement>("[aria-current]");
    if (row && here) row.scrollLeft = here.offsetLeft - row.offsetLeft - (row.clientWidth - here.offsetWidth) / 2;
  }, [path]);
  // A page inside somebody else's page has only its content.
  if (path.startsWith("/embed/")) {
    return (
      <main className="embed" id="main">
        {children}
      </main>
    );
  }
  const subnav = pillar && pillar.items.length > 1 ? pillar.items.filter((it) => !it.within) : null;
  // A guide is under Guides, and a network under Test networks.
  const within = pillar?.items.find((it) => it.href === path)?.within ?? pillar?.items.find((it) => it.href !== pillar.href && path.startsWith(`${it.href}/`))?.href;
  const python = path === PYTHON.href || within === PYTHON.href;
  return (
    <div className={`shell${app ? " shell-app" : ""}`} data-pillar={pillar?.id ?? "home"}>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header className="topbar">
        <Link href="/" className="brand">
          <Mark />
          <span className="brand-name">OpenFlux</span>
          <span className="sr-only">, home</span>
        </Link>
        <nav className="pillars" aria-label="Main">
          {PILLARS.map((p) => (
            <Link key={p.id} href={p.href} className="pillar-link" aria-current={pillar?.id === p.id && !python ? (path === p.href ? "page" : "true") : undefined}>
              {p.label}
            </Link>
          ))}
          <Link href={PYTHON.href} className="pillar-link" aria-current={python ? (path === PYTHON.href ? "page" : "true") : undefined}>
            {PYTHON.label}
          </Link>
        </nav>
        <SiteSearch />
        <a className="repo-link" href={REPO_URL}>
          <GitHubIcon />
          <span>GitHub</span>
        </a>
        <MenuDrawer path={path} />
      </header>
      {subnav && (
        <nav className="subnav" aria-label={pillar!.label}>
          <Link href={pillar!.href} className="subnav-home" aria-current={path === pillar!.href ? "page" : undefined}>
            {pillar!.label}
          </Link>
          <div className="subnav-items" ref={subnavItems}>
            {subnav.map((it) => (
              <Link key={it.href} href={it.href} aria-current={path === it.href ? "page" : within === it.href ? "true" : undefined}>
                {it.label}
              </Link>
            ))}
          </div>
        </nav>
      )}
      <main className="main" id="main">
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}

function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="footer-brand">
        <Mark size={18} />
        <p>
          OpenFlux is open-source software for learning about, analysing and simulating energy systems. Code under the Apache License 2.0; data under the licence of each
          source.
        </p>
      </div>
      <nav aria-label="Footer">
        {PILLARS.map((p) => (
          <div key={p.id}>
            <h2>
              <Link href={p.href}>{p.label}</Link>
            </h2>
            <ul>
              {/* The single calculators are on the page Calculators. */}
              {p.items.filter((it) => !it.within).map((it) => (
                <li key={it.href}>
                  <Link href={it.href}>{it.label}</Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <div>
          <h2>Project</h2>
          <ul>
            <li>
              <a href={REPO_URL}>GitHub</a>
            </li>
            <li>
              <Link href="/about">About</Link>
            </li>
            <li>
              <Link href="/privacy">Privacy</Link>
            </li>
            <li>
              <Link href="/legal">Legal notice</Link>
            </li>
          </ul>
        </div>
      </nav>
    </footer>
  );
}

export function PageHead({ title, lead, children }: { title: string; lead?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {lead && <p>{lead}</p>}
      </div>
      {children && <div className="page-actions">{children}</div>}
    </header>
  );
}
