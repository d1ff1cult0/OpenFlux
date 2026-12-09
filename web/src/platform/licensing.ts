/**
 * Licence policy. This module decides what may leave the server.
 *
 * Rules
 * -----
 * 1. Every connector attaches the licence stated by its source to each frame.
 *    Where a source states the licence per response (Energy-Charts v2
 *    `license` field), the per-response statement is used, not an assumption.
 * 2. A licence is "open" only if it is CC BY 4.0, CC0 or public domain.
 *    Anything else, including an unrecognised or missing statement, is
 *    "restricted".
 * 3. Derived data (statistics, estimates, forecasts) carries the licences of
 *    all its inputs; if any input is restricted the result is restricted,
 *    because the restricting terms (e.g. EPEX SPOT market data via
 *    Energy-Charts) explicitly cover "raw or derived form".
 * 4. In the default PUBLIC data mode the API layer replaces restricted frames
 *    by a `Withheld` notice. Restricted data is only served in PRIVATE mode,
 *    which is meant for a single licensee's internal use and must not be
 *    exposed to the public.
 *
 * ENTSO-E Transparency Platform data is restricted unless the dataset's
 * document type is on ENTSO-E's "List of Data Available for Free Re-use"
 * (then CC BY 4.0). That list changes over time and could not be verified when
 * this code was written, so the allowlist below starts EMPTY. Add a document
 * type only after checking the current list on transparency.entsoe.eu, and
 * record the list version you checked.
 */

import type { Frame, FrameOrWithheld, License, Withheld } from "./types";

export type DataMode = "public" | "private";

export function dataMode(): DataMode {
  return process.env.OPENFLUX_DATA_MODE === "private" ? "private" : "public";
}

const OPEN_PATTERNS = [/\bCC[ -]?BY[ -]?4\.0\b/i, /\bCC0\b/i, /public domain/i];
// "CC BY-NC", "CC BY-SA" etc. are not treated as open for redistribution here.
const NOT_OPEN_PATTERNS = [/\bNC\b/, /non[- ]?commercial/i, /private and internal/i, /restricted/i];

export function classifyLicenseText(text: string | null | undefined): "open" | "restricted" {
  if (!text) return "restricted";
  if (NOT_OPEN_PATTERNS.some((p) => p.test(text))) return "restricted";
  return OPEN_PATTERNS.some((p) => p.test(text)) ? "open" : "restricted";
}

/**
 * ENTSO-E document types confirmed on the free re-use list (CC BY 4.0).
 * Format: { "A65": "List of Data Available for Free Re-use, version <date>" }.
 * Intentionally empty until verified; see module documentation.
 */
export const ENTSOE_FREE_REUSE: Record<string, string> = {};

export function entsoeLicense(documentType: string): License {
  const verified = ENTSOE_FREE_REUSE[documentType];
  if (verified) {
    return {
      text: `CC BY 4.0 (ENTSO-E free re-use list: ${verified})`,
      class: "open",
      attribution: "Source: ENTSO-E Transparency Platform, CC BY 4.0",
      url: "https://transparency.entsoe.eu/",
    };
  }
  return {
    text: `ENTSO-E Transparency Platform terms of use; document type ${documentType} is not on the verified free re-use allowlist. Re-use requires the data owner's agreement (for day-ahead prices: the NEMOs).`,
    class: "restricted",
    attribution: "Source: ENTSO-E Transparency Platform (restricted, internal use only)",
    url: "https://transparency.entsoe.eu/content/static_content/Static%20content/terms%20and%20conditions/terms%20and%20conditions.html",
  };
}

/** Licences of all inputs; restricted if any input is restricted. */
export function combinedClass(frames: { provenance: { license: License }[] }[]): "open" | "restricted" {
  return frames.every((f) => f.provenance.every((p) => p.license.class === "open")) ? "open" : "restricted";
}

export function frameIsOpen(frame: Frame): boolean {
  return frame.provenance.length > 0 && frame.provenance.every((p) => p.license.class === "open");
}

/** Applies the data-mode policy to a frame before it is returned by the API. */
export function withheldNotice(dataset: string, license?: License): Withheld {
  return {
    withheld: true,
    dataset,
    reason:
      "This dataset is not licensed for public redistribution. It is withheld because the server runs in public data mode.",
    license: license ?? { text: "No licence statement", class: "restricted", attribution: "" },
  };
}

export function enforce(frame: Frame, dataset: string, mode: DataMode = dataMode()): FrameOrWithheld {
  if (mode === "private" || frameIsOpen(frame)) return frame;
  return withheldNotice(dataset, frame.provenance.find((p) => p.license.class !== "open")?.license);
}

/**
 * Pre-flight check for datasets whose licence is known before fetching: in
 * public mode restricted data is never downloaded, so it never enters the
 * local archive of a public server. Returns a notice, or null to proceed.
 */
export function refuseBeforeFetch(dataset: string, license: License, mode: DataMode = dataMode()): Withheld | null {
  return mode === "public" && license.class !== "open" ? withheldNotice(dataset, license) : null;
}
