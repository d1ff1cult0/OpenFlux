import type { NetworkDoc } from "./types";

/**
 * The network someone works on, by reference, so that the Grid workbench and the
 * Simulation lab can pass it on in an address: a library case with changes, or a
 * network that is kept in this tab because a link cannot contain it.
 */
export interface NetworkRef {
  /** Library case. */
  caseId?: string;
  /** Network kept in this tab, by the id that `keep` gave it. */
  from?: string;
  /** Changes, as in gridLink.ts. */
  add?: string;
  set?: string;
  loadScale?: number;
  /** Where the buses are drawn, if someone moved them, as in sharedNetwork.ts. */
  at?: string;
}

/** A network that a link cannot contain. */
export interface Kept {
  network: NetworkDoc;
  /** What an import left out or approximated. */
  notes: string[];
  /** The network before the edits, if there are any. */
  original?: NetworkDoc;
  /** Where the buses are drawn, as in sharedNetwork.ts. */
  places?: string;
}

/** Longer links get cut off by mail and chat programs. */
export const MAX_LINK = 4000;
/** What the load slider of the workbench offers. */
export const LOAD_SCALE = { min: 0.1, max: 1.6 };

/** What the Grid workbench opens with: small enough to read every value, and the network of the home page. */
export const DEFAULT_CASE = "pglib_case14_ieee";
/** What the Simulation lab opens with: large enough for a study to find something. */
export const LAB_CASE = "pglib_case118_ieee";

const KEPT = "openflux.network.";
const ORDER = "openflux.networks";
const CURRENT = "openflux.current";
/** Networks kept at a time; the Back button rarely needs more. */
const MAX_KEPT = 5;

const order = () => JSON.parse(sessionStorage.getItem(ORDER) ?? "[]") as string[];

function forget(id: string) {
  sessionStorage.removeItem(KEPT + id);
  sessionStorage.setItem(ORDER, JSON.stringify(order().filter((other) => other !== id)));
}

/**
 * Keeps a network in this tab and returns its id, for `from=<id>` in an address.
 * With `id` it replaces that one. Throws if it is too large for the browser's storage.
 */
export function keep(kept: Kept, id = Math.random().toString(36).slice(2, 10)): string {
  const text = JSON.stringify(kept);
  forget(id);
  for (;;) {
    const others = order();
    try {
      if (others.length >= MAX_KEPT) throw new Error("full");
      sessionStorage.setItem(KEPT + id, text);
      sessionStorage.setItem(ORDER, JSON.stringify([...others, id]));
      return id;
    } catch (e) {
      if (!others.length) throw e;
      forget(others[0]);
    }
  }
}

export function kept(id: string): Kept | null {
  const found = JSON.parse(sessionStorage.getItem(KEPT + id) ?? "null") as Kept | null;
  return found?.network?.format === "openflux.network" ? found : null;
}

/** Remembers what is open, for the next tool that is opened without a network in its address. */
export function remember(ref: NetworkRef): void {
  try {
    sessionStorage.setItem(CURRENT, JSON.stringify(ref));
  } catch {
    // The other tool then opens its usual network.
  }
}

/** What was open last in this tab, unless it is `usual`, the network that the tool opens anyway. */
export function current(usual?: string): NetworkRef | null {
  const ref = JSON.parse(sessionStorage.getItem(CURRENT) ?? "null") as NetworkRef | null;
  if (!ref || (ref.from && !kept(ref.from))) return null;
  return ref.caseId === usual && !isChanged(ref) && !ref.at ? null : ref;
}

export const isChanged = (ref: NetworkRef) => !!(ref.add || ref.set || (ref.loadScale ?? 1) !== 1);

/** The query of a network. The lab calls the load factor `scale`, as its `load` is a profile. */
export function refQuery(ref: NetworkRef, factor: "load" | "scale"): string {
  return [
    ref.from ? `from=${ref.from}` : `case=${ref.caseId}`,
    ref.add && `add=${ref.add}`,
    ref.set && `set=${ref.set}`,
    ref.loadScale !== undefined && ref.loadScale !== 1 && `${factor}=${ref.loadScale}`,
  ]
    .filter(Boolean)
    .join("&");
}

/** Reads what is valid and leaves out the rest. */
export function parseRef(get: (name: string) => string | undefined, factor: "load" | "scale"): NetworkRef {
  const out: NetworkRef = {};
  const [caseId, from, add, set, scale] = ["case", "from", "add", "set", factor].map(get);
  if (from && /^[a-z0-9]{1,12}$/.test(from)) out.from = from;
  else if (caseId && /^[a-z0-9_]+$/i.test(caseId)) out.caseId = caseId;
  if (add && add.length <= MAX_LINK) out.add = add;
  if (set && set.length <= MAX_LINK) out.set = set;
  if (scale && Number(scale) >= LOAD_SCALE.min && Number(scale) <= LOAD_SCALE.max) out.loadScale = Number(scale);
  return out;
}
