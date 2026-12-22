import { placeNetwork } from "@/engine/placing";
import type { NetworkDoc } from "@/engine/types";

/** What the marks in the drawings of networks mean. */
export function NetworkKey() {
  return (
    <>
      <span className="key generator">generator</span>
      <span className="key bus">other bus</span>
      <span className="key transformer">transformer</span>
    </>
  );
}

/** A still picture of a large network, drawn on the server: one path for each kind of mark. */
export function NetworkSketch({ net, label }: { net: NetworkDoc; label: string }) {
  const { viewBox, dot, buses, branches } = placeNetwork(net);
  const at = new Map(buses.map((b) => [b.id, `${b.x} ${b.y}`]));
  const lines = (transformer: boolean) =>
    branches
      .filter((b) => b.on && b.transformer === transformer)
      .map((b) => `M${at.get(b.from)}L${at.get(b.to)}`)
      .join("");
  // A line of length zero with round ends is a dot.
  const dots = (generator: boolean) =>
    buses
      .filter((b) => b.generator === generator)
      .map((b) => `M${b.x} ${b.y}h0`)
      .join("");
  return (
    <figure className="network-sketch">
      <svg viewBox={viewBox} role="img" aria-label={label}>
        <path className="line" d={lines(false)} strokeWidth={dot / 5} />
        <path className="transformer" d={lines(true)} strokeWidth={dot / 4} />
        <path className="bus" d={dots(false)} strokeWidth={dot} />
        <path className="generator" d={dots(true)} strokeWidth={1.5 * dot} />
      </svg>
      <figcaption>
        <NetworkKey />
      </figcaption>
    </figure>
  );
}
