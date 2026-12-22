import { parseCountryMonth, type CountryMonth } from "./countryLoad";
import { parseRef, refQuery, type NetworkRef } from "./current";
import { ELEMENTS, type Elements } from "./screening";
import type { LoadingDirection } from "./types";

/** The experiments of the Simulation lab and their settings in the address, so that a link holds a complete experiment. */

export const EXPERIMENTS = {
  "n-1": { label: "N-1 outages", id: "n-1-branch-contingency-screening" },
  "n-2": { label: "N-2 outages", id: "n-2-branch-contingency-screening" },
  capacity: { label: "Connection capacity", id: "connection-capacity" },
  "load-scaling": { label: "Load scaling", id: "load-scaling-sweep" },
  "maximum-loading": { label: "Maximum loading", id: "maximum-loading" },
  "load-profile": { label: "Load profile", id: "load-profile" },
} as const;
export type Experiment = keyof typeof EXPERIMENTS;

export type Connect = "generation" | "load";

/** Percent of rating A. */
export const OVERLOAD = { min: 50, max: 300 };

export interface LabSettings extends NetworkRef {
  experiment: Experiment;
  method: "ac" | "dc";
  direction: LoadingDirection;
  step: number;
  /** Connection capacity: what is connected. */
  connect: Connect;
  /** Connection capacity: the limits must hold after the outage of any branch too. */
  secure: boolean;
  /** In a load profile, generators without a column share the change in load. */
  follow: boolean;
  /** The load profile is the measured load of a country, instead of the example. */
  load: CountryMonth | null;
  /** What the N-1 screening takes out. */
  elements: Elements;
  /** Outages: loading in percent above which a branch counts as overloaded. */
  overload: number;
  /** Outages: hold generators at their reactive limits. */
  qLimits: boolean;
  /** Share the difference between generation and load over all generators first. */
  balance: boolean;
}

/** Only the settings that the experiment uses. */
export function labQuery(s: LabSettings): string {
  const q = new URLSearchParams({ experiment: s.experiment });
  if (s.experiment === "maximum-loading") q.set("direction", s.direction);
  else if (s.experiment === "capacity") {
    q.set("connect", s.connect);
    if (s.secure) q.set("secure", "1");
  } else if (s.experiment === "load-profile") {
    if (s.load) {
      q.set("load", s.load.country);
      q.set("month", s.load.month);
    }
    q.set("generation", s.follow ? "follows" : "fixed");
  }
  else q.set("method", s.method);
  if (s.experiment === "load-scaling") q.set("step", String(s.step));
  if (s.experiment === "n-1" && s.elements !== "branches") q.set("elements", s.elements);
  if ((s.experiment === "n-1" || s.experiment === "n-2") && s.overload !== 100) q.set("overload", String(s.overload));
  if ((s.experiment === "n-1" || s.experiment === "n-2") && s.method === "ac" && s.qLimits) q.set("qlimits", "1");
  if (s.balance) q.set("balance", "1");
  return `${refQuery(s, "scale")}&${q}`;
}

/** Reads what is valid and leaves out the rest. */
export function parseLabQuery(get: (name: string) => string | undefined): Partial<LabSettings> {
  const out: Partial<LabSettings> = parseRef(get, "scale");
  const [experiment, method, direction, step] = ["experiment", "method", "direction", "step"].map(get);
  if (experiment && Object.hasOwn(EXPERIMENTS, experiment)) out.experiment = experiment as Experiment;
  if (method === "ac" || method === "dc") out.method = method;
  if (direction === "load_and_generation" || direction === "load_only") out.direction = direction;
  if (step && Number(step) >= 0.005 && Number(step) <= 0.5) out.step = Number(step);
  const elements = get("elements");
  if (elements && Object.hasOwn(ELEMENTS, elements)) out.elements = elements as Elements;
  const overload = Number(get("overload"));
  if (overload >= OVERLOAD.min && overload <= OVERLOAD.max) out.overload = overload;
  const load = parseCountryMonth(get("load"), get("month"));
  if (load) out.load = load;
  const generation = get("generation");
  if (generation === "follows" || generation === "fixed") out.follow = generation === "follows";
  const connect = get("connect");
  if (connect === "generation" || connect === "load") out.connect = connect;
  if (get("secure") === "1") out.secure = true;
  if (get("qlimits") === "1") out.qLimits = true;
  if (get("balance") === "1") out.balance = true;
  return out;
}
