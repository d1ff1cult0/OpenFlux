"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

const I = {
  overview: "M2 13h3V8H2zM6.5 13h3V3h-3zM11 13h3V6h-3z",
  markets: "M2 12l3.5-4 3 2.5L14 4M10.5 4H14v3.5",
  grid: "M4 4h.01M12 4h.01M8 12h.01M4 4l8 0M4 4l4 8M12 4l-4 8",
  forecast: "M2 11c2-1 3-5 5-5s2.5 3 4 3 2-2 3-3M2 14h12",
  lab: "M6 2v4L2.5 13h11L10 6V2M5 2h6",
  validation: "M3 8.5l3 3 7-7",
  sources: "M3 3h10v10H3zM3 6.5h10M6.5 6.5V13",
};

function Icon({ d }: { d: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export function Mark() {
  // Three buses joined by branches: the smallest meshed network.
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M4 15L10 4L16 15Z" fill="none" stroke="#1b1d1f" strokeWidth="1.5" />
      <rect x="2" y="13" width="4" height="4" fill="#0d5ea6" />
      <rect x="8" y="2" width="4" height="4" fill="#1b1d1f" />
      <rect x="14" y="13" width="4" height="4" fill="#1b1d1f" />
    </svg>
  );
}

const NAV: { section: string; items: { href: string; label: string; icon: string }[] }[] = [
  {
    section: "Explore",
    items: [
      { href: "/", label: "Energy overview", icon: I.overview },
      { href: "/markets", label: "Market explorer", icon: I.markets },
    ],
  },
  {
    section: "Engineer",
    items: [
      { href: "/grid", label: "Grid workbench", icon: I.grid },
      { href: "/lab", label: "Simulation lab", icon: I.lab },
      { href: "/forecasting", label: "Forecasting lab", icon: I.forecast },
    ],
  },
  {
    section: "Trust",
    items: [
      { href: "/validation", label: "Validation & benchmarks", icon: I.validation },
      { href: "/sources", label: "Data sources & licences", icon: I.sources },
    ],
  },
];

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  return (
    <div className="shell">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <aside className="sidebar">
        <Link href="/" className="brand">
          <Mark />
          <span className="brand-name">OpenFlux</span>{" "}
          <span className="brand-version">v0.1</span>
          <span className="sr-only">, home</span>
        </Link>
        <nav className="nav" aria-label="Main">
          {NAV.map((g) => (
            <div key={g.section}>
              <div className="nav-section">{g.section}</div>
              {g.items.map((it) => (
                <Link key={it.href} href={it.href} aria-current={path === it.href ? "page" : undefined}>
                  <Icon d={it.icon} />
                  {it.label}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span>Open-source energy systems engineering</span>
          <span>
            <Link href="/about">About</Link> · <Link href="/privacy">Privacy</Link> · <Link href="/legal">Legal notice</Link>
          </span>
        </div>
      </aside>
      <div className="main" id="main">
        {children}
      </div>
    </div>
  );
}

export function PageHead({ title, lead, children }: { title: string; lead?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {lead && <p>{lead}</p>}
      </div>
      <div className="spacer" />
      {children}
    </header>
  );
}
