import { computeLayout } from "@/engine/forceLayout";
import type { NetworkDoc } from "@/engine/types";

/** A still picture of a network, drawn on the server: one path for each kind of mark. */
export function NetworkSketch({ net, label }: { net: NetworkDoc; label: string }) {
  const layout = computeLayout(net);
  const xy = [...layout.values()];
  const [x0, y0] = [Math.min(...xy.map((p) => p.x)), Math.min(...xy.map((p) => p.y))];
  const [w, h] = [Math.max(...xy.map((p) => p.x)) - x0, Math.max(...xy.map((p) => p.y)) - y0];
  const size = 1000;
  const k = size / Math.max(w, h, 1);
  const at = (id: number) => {
    const p = layout.get(id)!;
    return `${Math.round((p.x - x0) * k)} ${Math.round((p.y - y0) * k)}`;
  };
  // A line of length zero with round ends is a dot.
  const dots = (ids: number[]) => ids.map((id) => `M${at(id)}h0`).join("");
  const lines = net.branches.filter((b) => b.in_service !== false && layout.has(b.from) && layout.has(b.to));
  const path = (transformer: boolean) => lines.filter((b) => (b.kind === "transformer") === transformer).map((b) => `M${at(b.from)}L${at(b.to)}`).join("");
  const generators = new Set(net.generators.map((g) => g.bus));
  const ids = net.buses.map((b) => b.id).filter((id) => layout.has(id));
  const dot = Math.max(5, Math.min(26, 260 / Math.sqrt(ids.length)));
  const pad = 2 * dot;
  return (
    <figure className="network-sketch">
      <svg viewBox={`${-pad} ${-pad} ${Math.round(w * k + 2 * pad)} ${Math.round(h * k + 2 * pad)}`} role="img" aria-label={label}>
        <path className="line" d={path(false)} strokeWidth={dot / 5} />
        <path className="transformer" d={path(true)} strokeWidth={dot / 4} />
        <path className="bus" d={dots(ids.filter((id) => !generators.has(id)))} strokeWidth={dot} />
        <path className="generator" d={dots(ids.filter((id) => generators.has(id)))} strokeWidth={1.5 * dot} />
      </svg>
      <figcaption>
        <span className="key generator">generator</span>
        <span className="key bus">other bus</span>
        <span className="key transformer">transformer</span>
      </figcaption>
    </figure>
  );
}
