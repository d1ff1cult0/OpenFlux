/**
 * Site map: the pillars of OpenFlux and their destinations (ARCHITECTURE.md,
 * ADR-008). Navigation, pillar hub pages and the landing page read from here,
 * so a new tool or section is added in one place.
 */

export const REPO_URL = "https://github.com/d1ff1cult0/OpenFlux";

/**
 * Address used in the page metadata (absolute links to the preview image).
 * Fixed when the site is built, because most pages are built once.
 */
export const SITE_URL = process.env.OPENFLUX_SITE_URL?.trim() || "https://openflux.eu";

export type PillarId = "learn" | "explore" | "engineer" | "trust";

export interface Destination {
  href: string;
  label: string;
  /** One sentence: what a visitor can do there. */
  summary: string;
  /** Shown but not yet available. */
  planned?: boolean;
}

export interface Pillar {
  id: PillarId;
  label: string;
  href: string;
  /** What the pillar is for, in one line. */
  tagline: string;
  items: Destination[];
}

export const PILLARS: Pillar[] = [
  {
    id: "learn",
    label: "Learn",
    href: "/learn",
    tagline: "Courses on energy systems, with equations you can change and run.",
    items: [{ href: "/learn", label: "Courses", summary: "Subjects, courses and chapters with worked examples and self-tests." }],
  },
  {
    id: "explore",
    label: "Explore",
    href: "/explore",
    tagline: "Open European electricity data: prices, generation, flows.",
    items: [
      { href: "/explore/overview", label: "Energy overview", summary: "Prices across Europe, generation mix, cross-border flows and carbon intensity for one country." },
      { href: "/explore/markets", label: "Market explorer", summary: "Day-ahead prices of several bidding zones side by side: time series, duration curves, heatmaps." },
    ],
  },
  {
    id: "engineer",
    label: "Engineer",
    href: "/engineer",
    tagline: "Network models and simulations on a validated Rust engine.",
    items: [
      { href: "/engineer/grid", label: "Grid workbench", summary: "Open or import a network, edit it and solve AC or DC power flow in your browser." },
      { href: "/engineer/lab", label: "Simulation lab", summary: "N-1 and N-2 outage screening, load profiles over a year and maximum loading (PV curves) on library or imported networks, as links and reproducible records." },
      { href: "/engineer/networks", label: "Test networks", summary: "IEEE, PGLib and other test systems from 2 to 2,853 buses: data, solved power flow and downloads for MATPOWER." },
      { href: "/engineer/forecasting", label: "Forecasting lab", summary: "Baseline price and load forecasts with rolling backtests and prediction intervals." },
      { href: "/engineer/convert", label: "Convert files", summary: "PSS/E RAW files to MATPOWER cases, in your browser, with a list of what could not be converted exactly." },
      { href: "/engineer/api", label: "API", summary: "Open energy data, the case library and the power-flow engine over HTTP, with licences in every response." },
      { href: "/engineer/install", label: "Run it yourself", summary: "The engine as a command, a Python package or tools for an AI assistant, with pandapower and PyPSA, or the whole platform with Docker." },
    ],
  },
  {
    id: "trust",
    label: "Trust",
    href: "/trust",
    tagline: "How far the results can be trusted, and where the data comes from.",
    items: [
      { href: "/trust/validation", label: "Validation & benchmarks", summary: "The engine checked against PYPOWER on the PGLib corpus, with runtimes." },
      { href: "/trust/sources", label: "Data sources & licences", summary: "Every data source, its licence and what is withheld on a public server." },
    ],
  },
];

/** Title and description of a pillar or tool, for search results and link previews. */
export function pageMetadata(href: string): { title: string; description: string } {
  for (const p of PILLARS) {
    if (p.href === href) return { title: p.label, description: p.tagline };
    const item = p.items.find((i) => i.href === href);
    if (item) return { title: item.label, description: item.summary };
  }
  throw new Error(`no page ${href} in the site map`);
}

/** The pillar a path belongs to, if any. */
export function pillarOf(path: string): Pillar | undefined {
  return PILLARS.find((p) => path === p.href || path.startsWith(`${p.href}/`));
}

/** Full-height application pages (no site footer, dense chrome). */
export function isAppPage(path: string): boolean {
  return path === "/engineer/grid";
}
