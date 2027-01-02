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
  /** Title in search results, in the words people search with; the label if absent. */
  search?: string;
  /** Shown but not yet available. */
  planned?: boolean;
  /** Part of another page of the pillar: reached from there, and not in the navigation. */
  within?: string;
}

export interface Pillar {
  id: PillarId;
  label: string;
  href: string;
  /** What the pillar is for, in one line. */
  tagline: string;
  /** Title in search results; the label if absent. */
  search?: string;
  items: Destination[];
}

export const PILLARS: Pillar[] = [
  {
    id: "engineer",
    label: "Tools",
    href: "/engineer",
    search: "Power system analysis in the browser",
    tagline: "Network models and simulations on a validated Rust engine.",
    items: [
      { href: "/engineer/grid", search: "Online load flow calculator (AC and DC power flow)", label: "Grid workbench", summary: "Build, import or open a network and solve its AC or DC load flow in your browser. Free, without an account or installation." },
      { href: "/engineer/lab", search: "N-1 contingency analysis and PV curves online", label: "Simulation lab", summary: "N-1 and N-2 outage screening, the generation or load every bus can take, load profiles over a year and maximum loading (PV curves), as links and reproducible records." },
      { href: "/engineer/networks", search: "IEEE test systems and power flow test cases", label: "Test networks", summary: "IEEE, PGLib and other test systems from 2 to 2,853 buses: data, solved power flow and downloads for MATPOWER and PSS/E." },
      { href: "/engineer/forecasting", search: "Electricity price and load forecasting", label: "Forecasting lab", summary: "Baseline price and load forecasts with rolling backtests and prediction intervals." },
      { href: "/engineer/convert", search: "Converter for PSS/E RAW, MATPOWER and pandapower files", label: "Convert files", summary: "PSS/E RAW, pandapower and IEEE CDF files to MATPOWER cases, and any of them to PSS/E, in your browser, with a list of what could not be converted exactly." },
      { href: "/engineer/calculators", search: "Power system calculators: load flow, faults, Y-bus", label: "Calculators", summary: "Load flow step by step, short circuits and relays, cables and lines, motors and generators, stability and frequency, dispatch and prices, each with how the answer comes about." },
      { href: "/engineer/newton-raphson", within: "/engineer/calculators", search: "Newton-Raphson load flow calculator with steps", label: "Load flow, step by step", summary: "Newton-Raphson, fast decoupled, Gauss-Seidel and DC load flow for your own exercise, with every matrix, mismatch and correction." },
      { href: "/engineer/per-unit", within: "/engineer/calculators", search: "Per-unit calculator for lines and transformers", label: "Per-unit calculator", summary: "Datasheet values of a line, cable or transformer in per unit, as a row for MATPOWER, and impedances from one base to another." },
      { href: "/engineer/y-bus", within: "/engineer/calculators", search: "Y-bus calculator: bus admittance matrix online", label: "Y-bus calculator", summary: "The bus admittance matrix from line data, with what every element is made of, to copy into Python, MATLAB or LaTeX." },
      { href: "/engineer/ptdf-lodf", within: "/engineer/calculators", search: "PTDF and LODF calculator online", label: "PTDF and LODF calculator", summary: "How a transfer divides over the lines of a network, and where the flow of a line goes when it trips, from line data." },
      { href: "/engineer/pv-curve", within: "/engineer/calculators", search: "PV curve calculator: voltage stability and maximum load", label: "PV curve calculator", summary: "How the voltage falls when a load grows, the largest load a line can carry, the margin to voltage collapse, and what capacitors change, with every step." },
      { href: "/engineer/short-circuit", within: "/engineer/calculators", search: "Short-circuit calculator for unsymmetrical faults", label: "Short-circuit calculator", summary: "Fault currents and voltages for three-phase, single line-to-ground, line-to-line and double line-to-ground faults, with sequence networks, vector groups and every step." },
      { href: "/engineer/transformer-short-circuit", within: "/engineer/calculators", search: "Transformer short-circuit current calculator, IEC 60909", label: "Short circuit behind a transformer", summary: "The largest and smallest short-circuit current at a distribution transformer and at the end of a cable, by IEC 60909, with every step." },
      { href: "/engineer/relay-coordination", within: "/engineer/calculators", search: "Overcurrent relay coordination calculator: IDMT, TMS", label: "Overcurrent relay coordination", summary: "When an inverse-time relay trips, and the time multiplier that lets the relay behind it wait, with IEC and IEEE curves and every step." },
      { href: "/engineer/economic-dispatch", within: "/engineer/calculators", search: "Economic dispatch calculator with limits, losses and steps", label: "Economic dispatch calculator", summary: "The cheapest output of every power plant for a demand, by equal incremental cost, with limits, losses, merit order and every step." },
      { href: "/engineer/locational-prices", within: "/engineer/calculators", search: "LMP calculator: locational marginal prices, DC OPF", label: "Locational marginal prices", summary: "The cheapest dispatch in a network with line limits (DC optimal power flow), the price at every bus, and where its next MWh comes from." },
      { href: "/engineer/synchronous-generator", within: "/engineer/calculators", search: "Synchronous generator calculator with capability curve", label: "Synchronous generator", summary: "Excitation, load angle and pull-out power, and the capability curve with the limits of stator, field and stability." },
      { href: "/engineer/induction-motor", within: "/engineer/calculators", search: "Induction motor calculator: slip, torque-speed curve", label: "Induction motor", summary: "Current, torque, power and efficiency from the equivalent circuit, with the torque-speed curve, pull-out torque, the start in star and delta, and every step." },
      { href: "/engineer/symmetrical-components", within: "/engineer/calculators", search: "Symmetrical components calculator with steps", label: "Symmetrical components", summary: "Three unbalanced voltages or currents as zero, positive and negative sequence, and back, with phasor diagrams and every step." },
      { href: "/engineer/frequency-control", within: "/engineer/calculators", search: "Frequency control calculator: droop, inertia, nadir", label: "Frequency control", summary: "How far the frequency falls when load is switched on or a plant trips, how two generators share it by their droop, and what inertia changes, with every step." },
      { href: "/engineer/transient-stability", within: "/engineer/calculators", search: "Critical clearing time calculator: equal-area criterion", label: "Critical clearing time", summary: "How long a fault may last before a generator loses synchronism: equal-area criterion, swing curve and the point-by-point table." },
      { href: "/engineer/line-parameters", within: "/engineer/calculators", search: "Overhead line R, X and C calculator from tower geometry", label: "Line parameters from geometry", summary: "Resistance, reactance and capacitance per kilometre of an overhead line, positive and zero sequence, from the positions of its conductors, with bundles and earth wires." },
      { href: "/engineer/line-rating", within: "/engineer/calculators", search: "Line ampacity calculator: IEEE 738, by wind and temperature", label: "Line rating", summary: "How much current an overhead line may carry by air temperature, wind and sun (IEEE 738), how hot the conductor gets, and what dynamic line rating gains, with every step." },
      { href: "/engineer/sag-tension", within: "/engineer/calculators", search: "Sag and tension calculator for overhead lines, with steps", label: "Sag and tension", summary: "How far an overhead line hangs down and how hard it pulls, by temperature, with ice, wind and creep, from a catenary and with every step." },
      { href: "/engineer/transformer-tests", within: "/engineer/calculators", search: "Transformer open and short circuit test calculator", label: "Transformer tests", summary: "The equivalent circuit of a transformer from its open-circuit and short-circuit test, with voltage regulation, efficiency and every step." },
      { href: "/engineer/transmission-line", within: "/engineer/calculators", search: "Transmission line calculator: ABCD, voltage regulation", label: "Transmission line calculator", summary: "Sending-end voltage and current, regulation, efficiency and ABCD constants with the short, medium and long line models." },
      { href: "/engineer/three-phase-power", within: "/engineer/calculators", search: "Three-phase power calculator: kW to A, kVA, star, delta", label: "Three-phase power", summary: "From kW to ampere and back, with kvar and kVA, the impedance of a load in star or delta, and every step." },
      { href: "/engineer/voltage-drop", within: "/engineer/calculators", search: "Voltage drop calculator for cables: mm², three-phase, DC", label: "Voltage drop in a cable", summary: "How much voltage a copper or aluminium cable loses, the smallest cross-section within a limit and the greatest length, for three phases, one phase and DC." },
      { href: "/engineer/power-factor", within: "/engineer/calculators", search: "Power factor correction calculator: kvar and µF, with steps", label: "Power factor correction", summary: "The capacitors that raise the power factor of a load, in kvar and in µF for star and delta, and what they save in current and losses." },
      { href: "/engineer/api", search: "Power flow and European energy data API", label: "API", summary: "Open energy data, the case library and the power-flow engine over HTTP, with licences in every response." },
      { href: "/engineer/install", search: "Power flow in Rust, Python and Docker", label: "Python & command line", summary: "The engine as a command, a Python package or tools for an AI assistant, with pandapower and PyPSA, or the whole platform with Docker." },
      { href: "/engineer/python", within: "/engineer/install", search: "Python reference: power flow, N-1, pandapower and PyPSA", label: "Python reference", summary: "Every function and class of the openflux Python package: power flow, N-1, connection capacity, pandapower, PyPSA and matrices." },
    ],
  },
  {
    id: "learn",
    label: "Learn",
    href: "/learn",
    search: "Free power systems course",
    tagline: "Courses on energy systems, with equations you can change and run.",
    items: [
      { href: "/learn", label: "Courses", summary: "Subjects, courses and chapters with worked examples and self-tests." },
      { href: "/learn/guides", label: "Guides", summary: "Short guides that each answer one practical question, with Python code that runs and its output." },
      { href: "/learn/practice", label: "Practice", search: "Power flow practice problems with solutions", summary: "Practice problems on per unit, three-phase power, line parameters, the Y-bus, DC power flow, Newton-Raphson, N-1, voltage collapse, short circuits, transient stability, economic dispatch and locational prices, with new numbers every time, answers checked and worked solutions." },
      { href: "/teach", label: "Teach", search: "Power flow assignments and live networks for teaching", summary: "Power-flow assignments with a different case and answer key for every student, live networks for a course page, and studies as links. Free, without accounts." },
    ],
  },
  {
    id: "explore",
    label: "Energy data",
    href: "/explore",
    search: "Open European electricity data",
    tagline: "Open European electricity data: prices, generation, flows.",
    items: [
      { href: "/explore/prices", search: "Electricity prices today and tomorrow in Europe", label: "Prices today", summary: "The electricity price of every hour of today and tomorrow in 15 European price zones, the cheapest hours to come, and two years month by month." },
      { href: "/explore/overview", search: "European electricity prices and generation mix", label: "Energy overview", summary: "Prices across Europe, generation mix, cross-border flows and carbon intensity for one country." },
      { href: "/explore/battery", search: "Battery arbitrage calculator with day-ahead prices", label: "Battery value", summary: "What a battery of your size could at most have earned with the day-ahead prices of the last year in 15 European price zones, month by month, and its best schedule for any day." },
      { href: "/explore/markets", search: "Compare day-ahead electricity prices in Europe", label: "Market explorer", summary: "Day-ahead prices of several bidding zones side by side: time series, duration curves, heatmaps." },
    ],
  },
  {
    id: "trust",
    label: "Validation",
    href: "/trust",
    tagline: "How far the results can be trusted, and where the data comes from.",
    items: [
      { href: "/trust/validation", search: "Power flow validation and benchmarks", label: "Validation & benchmarks", summary: "The engine checked against PYPOWER on the PGLib corpus, with runtimes." },
      { href: "/trust/sources", label: "Data sources & licences", summary: "Every data source, its licence and what is withheld on a public server." },
    ],
  },
];

/** A page in the main navigation next to the pillars: what many visitors come for, and would not look for under Tools. */
export const PYTHON = { href: "/engineer/install", label: "Python" };

/** Search results cut a title after about 60 characters. */
export const TITLE_LENGTH = 60;

/** The title of a page, with the name of the site behind it when there is room for that. */
export function pageTitle(title: string): string | { absolute: string } {
  return `${title} · OpenFlux`.length > TITLE_LENGTH ? { absolute: title } : title;
}

export interface PageMetadata {
  title: string | { absolute: string };
  description: string;
  /** One address per page, whatever a link adds after the "?". */
  alternates: { canonical: string };
  /** For a tool: a picture of it in link previews, from scripts/screenshots.mjs. */
  openGraph?: { type: "website"; siteName: string; images: { url: string; width: number; height: number; alt: string }[] };
}

/** Title, description and address of a pillar or tool, for search results and link previews. */
export function pageMetadata(href: string): PageMetadata {
  for (const p of PILLARS) {
    const page = p.href === href ? { ...p, summary: p.tagline } : p.items.find((i) => i.href === href);
    if (!page) continue;
    const tool = (p.id === "engineer" && href !== p.href) || href === "/explore/battery";
    return {
      title: pageTitle(page.search ?? page.label),
      description: page.summary,
      alternates: { canonical: href },
      // This replaces the values of the layout, so it repeats them.
      ...(tool && { openGraph: { type: "website", siteName: "OpenFlux", images: [{ url: `/screens/share-${href.split("/").pop()}.jpg`, width: 1200, height: 630, alt: `The page "${page.label}" of OpenFlux` }] } }),
    };
  }
  throw new Error(`no page ${href} in the site map`);
}

/** The pillar a path belongs to, if any. */
export function pillarOf(path: string): Pillar | undefined {
  return PILLARS.find((p) => path === p.href || path.startsWith(`${p.href}/`) || p.items.some((i) => i.href === path));
}

/** Full-height application pages (dense chrome). */
export function isAppPage(path: string): boolean {
  return path === "/engineer/grid";
}
