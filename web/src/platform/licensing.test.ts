import { describe, expect, it } from "vitest";
import { classifyLicenseText, combinedClass, enforce, entsoeLicense } from "./licensing";
import { isWithheld, type Frame, type License } from "./types";

// Synthetic frames: only the provenance matters for licence decisions.
function frame(licenses: License[]): Frame {
  return {
    timestamps: [0, 3_600_000],
    resolutionMinutes: 60,
    series: [{ key: "x", label: "x", unit: "EUR/MWh", values: [1, 2] }],
    provenance: licenses.map((license) => ({
      source: "test",
      dataset: "synthetic",
      endpoint: "https://example.invalid/",
      retrievedAt: "2026-01-01T00:00:00Z",
      status: "synthetic",
      license,
    })),
    quality: { expectedPoints: 2, presentPoints: 2, gaps: [], duplicates: 0, implausible: 0, notes: [] },
  } as unknown as Frame;
}
const OPEN: License = { text: "CC BY 4.0", class: "open", attribution: "A" };
const RESTRICTED: License = { text: "private and internal use only", class: "restricted", attribution: "B" };

describe("classifyLicenseText", () => {
  it("accepts open licences", () => {
    expect(classifyLicenseText("CC BY 4.0, Bundesnetzagentur | SMARD.de")).toBe("open");
    expect(classifyLicenseText("CC0")).toBe("open");
  });
  it("rejects restricted, non-commercial and missing licences", () => {
    expect(classifyLicenseText("Data only for private and internal use")).toBe("restricted");
    expect(classifyLicenseText("CC BY-NC 4.0")).toBe("restricted");
    expect(classifyLicenseText("")).toBe("restricted");
    expect(classifyLicenseText(undefined)).toBe("restricted");
    expect(classifyLicenseText("All rights reserved")).toBe("restricted");
  });
});

describe("enforce", () => {
  it("serves open frames in public mode", () => {
    const f = frame([OPEN]);
    expect(enforce(f, "d", "public")).toBe(f);
  });
  it("withholds restricted frames in public mode without leaking values", () => {
    const out = enforce(frame([RESTRICTED]), "d", "public");
    expect(isWithheld(out)).toBe(true);
    expect(JSON.stringify(out)).not.toContain('"values"');
  });
  it("withholds frames that mix open and restricted inputs (licences propagate)", () => {
    expect(isWithheld(enforce(frame([OPEN, RESTRICTED]), "d", "public"))).toBe(true);
    expect(combinedClass([frame([OPEN]), frame([RESTRICTED])])).toBe("restricted");
  });
  it("withholds frames without provenance", () => {
    expect(isWithheld(enforce(frame([]), "d", "public"))).toBe(true);
  });
  it("serves everything in private mode", () => {
    expect(isWithheld(enforce(frame([RESTRICTED]), "d", "private"))).toBe(false);
  });
});

describe("entsoeLicense", () => {
  it("treats day-ahead prices (A44) as restricted", () => {
    expect(entsoeLicense("A44").class).toBe("restricted");
  });
  it("treats unverified document types as restricted", () => {
    expect(entsoeLicense("A65").class).toBe("restricted");
  });
});
