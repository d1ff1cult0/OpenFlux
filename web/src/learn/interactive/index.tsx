"use client";

import dynamic from "next/dynamic";
import type { ComponentType, ReactNode } from "react";
import type { InteractiveName } from "./names";

/**
 * Registry of interactive lesson components. A lesson refers to one by name
 * (`::interactive{component="per-unit" ...}`); the component receives the
 * directive's attributes as props. Every component computes from the real
 * equations or the real engine; none shows canned results (ADR-009). Only the
 * limits of `shared-connection` are computed beforehand, by the engine and a script.
 */
export type InteractiveProps = Record<string, string | number | boolean>;

const loading = () => <div className="interactive-loading">Loading the interactive figure…</div>;

const REGISTRY: Record<InteractiveName, ComponentType<InteractiveProps>> = {
  "per-unit": dynamic(() => import("./PerUnit").then((m) => m.PerUnit), { loading }),
  "three-phase": dynamic(() => import("./ThreePhase").then((m) => m.ThreePhase), { loading }),
  "power-flow": dynamic(() => import("./PowerFlow").then((m) => m.PowerFlow), { loading, ssr: false }),
  "pv-curve": dynamic(() => import("./PvCurve").then((m) => m.PvCurve), { loading }),
  "newton-map": dynamic(() => import("./NewtonMap").then((m) => m.NewtonMap), { loading }),
  "shared-connection": dynamic(() => import("./SharedConnection").then((m) => m.SharedConnection), { loading, ssr: false }),
};

export function Interactive({ name, props, caption }: { name: string; props: InteractiveProps; caption?: ReactNode }) {
  const C = (REGISTRY as Record<string, ComponentType<InteractiveProps> | undefined>)[name];
  return (
    <figure className="interactive">
      {C ? <C {...props} /> : <div className="callout callout-warning">Unknown interactive component “{name}”.</div>}
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}
