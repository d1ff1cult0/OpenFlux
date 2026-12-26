"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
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

/** On a phone, a figure that needs the engine or a year of data comes when the reader is close to it. */
function whenNear(Figure: ComponentType<InteractiveProps>) {
  return function WhenNear(props: InteractiveProps) {
    const ref = useRef<HTMLDivElement>(null);
    const [near, setNear] = useState(false);
    useEffect(() => {
      const margin = window.matchMedia("(max-width: 860px)").matches ? "1200px" : "1000000px";
      const watch = new IntersectionObserver((seen) => seen.some((e) => e.isIntersecting) && setNear(true), { rootMargin: margin });
      watch.observe(ref.current!);
      return () => watch.disconnect();
    }, []);
    return near ? <Figure {...props} /> : <div ref={ref}>{loading()}</div>;
  };
}

const REGISTRY: Record<InteractiveName, ComponentType<InteractiveProps>> = {
  "per-unit": dynamic(() => import("./PerUnit").then((m) => m.PerUnit), { loading }),
  "three-phase": dynamic(() => import("./ThreePhase").then((m) => m.ThreePhase), { loading }),
  "power-flow": whenNear(dynamic(() => import("./PowerFlow").then((m) => m.PowerFlow), { loading, ssr: false })),
  "pv-curve": dynamic(() => import("./PvCurve").then((m) => m.PvCurve), { loading }),
  "newton-map": dynamic(() => import("./NewtonMap").then((m) => m.NewtonMap), { loading }),
  "shared-connection": whenNear(dynamic(() => import("./SharedConnection").then((m) => m.SharedConnection), { loading, ssr: false })),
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
