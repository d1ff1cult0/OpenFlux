"use client";

import { useSyncExternalStore } from "react";
import type { Provenance } from "@/platform/types";
import { SITE_URL } from "@/site";

const noChange = () => () => {};

/** What to write under a figure or in a list of sources: who made the data, and where and when they were read. */
export function CiteData({ provenance, path }: { provenance: Provenance[]; path: string }) {
  const day = useSyncExternalStore(noChange, () => new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }), () => "");
  const sources = [...new Set(provenance.map((p) => p.license.attribution))];
  if (!sources.length) return null;
  return (
    <p className="cite-data">
      To cite: {sources.join("; ")}. Through OpenFlux, {SITE_URL}{path}{day && `, ${day}`}.
    </p>
  );
}
