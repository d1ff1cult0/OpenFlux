/**
 * Shared data model of the energy-intelligence platform.
 *
 * Every dataset that leaves a connector is a `Frame`: aligned UTC timestamps,
 * one or more named series with explicit units, and the provenance and licence
 * of every input. Analytics and forecasts produce frames too, with the licences
 * of their inputs propagated (see licensing.ts).
 */

/** How current / how real a dataset is. Shown on every visualisation. */
export type DataStatus =
  | "live" // latest values from a real-time feed
  | "delayed" // real measurements published with a delay
  | "historical" // archived real measurements
  | "forecast" // third-party forecast
  | "derived" // computed by OpenFlux from real data (statistics, estimates)
  | "model" // OpenFlux model output (our forecasts, backtests)
  | "simulated" // engine simulation results
  | "synthetic"; // artificial data, never real

export type LicenseClass = "open" | "restricted";

export interface License {
  /** Licence text as stated by the source (e.g. "CC BY 4.0 ... SMARD.de"). */
  text: string;
  class: LicenseClass;
  /** Attribution line to display with the data. */
  attribution: string;
  /** Link to the licence or terms. */
  url?: string;
}

export interface Provenance {
  source: string; // e.g. "Energy-Charts (Fraunhofer ISE)"
  dataset: string; // e.g. "Day-ahead price, BE"
  endpoint: string; // URL without secrets
  retrievedAt: string; // ISO time of the oldest cached response used
  /** ISO time at which the latest part was retrieved, if the data consists of parts of different age. */
  latestRetrievedAt?: string;
  status: DataStatus;
  license: License;
  note?: string;
}

export interface Series {
  key: string;
  label: string;
  unit: string;
  values: (number | null)[];
}

export interface QualityReport {
  expectedPoints: number;
  presentPoints: number;
  missingPoints: number;
  /** Gaps of one or more consecutive missing intervals, as [startMs, endMs]. */
  gaps: [number, number][];
  duplicateTimestamps: number;
  /** Values outside a plausible physical range for the quantity. */
  implausibleValues: number;
  notes: string[];
}

export interface Frame {
  /** Interval start times, Unix milliseconds, UTC, strictly increasing. */
  timestamps: number[];
  resolutionMinutes: number;
  series: Series[];
  provenance: Provenance[];
  quality: QualityReport;
}

/** A dataset that exists but may not be shown under the active data mode. */
export interface Withheld {
  withheld: true;
  dataset: string;
  reason: string;
  license: License;
}

export type FrameOrWithheld = Frame | Withheld;

export function isWithheld(x: unknown): x is Withheld {
  return typeof x === "object" && x !== null && (x as Withheld).withheld === true;
}
