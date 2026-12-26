import type { Layout } from "@/engine/layout";
import type { BusResult, NetworkDoc, PowerFlowResult } from "@/engine/types";

/* ───────────── colour scales ───────────── */

function lerp(a: number[], b: number[], t: number) {
  return a.map((v, i) => Math.round(v + (b[i] - v) * t));
}
const RED = [179, 38, 30];
const GREY = [150, 150, 142];
const BLUE = [13, 94, 166];
function voltageColor(vm: number, lo = 0.94, hi = 1.06): string {
  if (!Number.isFinite(vm)) return "#c9c9c1";
  // A bus that must be at exactly 1 pu has no range of its own.
  const range = (limit: number) => Math.max(Math.abs(limit - 1), 1e-3);
  if (vm < 1) return `rgb(${lerp(GREY, RED, Math.min(1, (1 - vm) / range(lo))).join(",")})`;
  return `rgb(${lerp(GREY, BLUE, Math.min(1, (vm - 1) / range(hi))).join(",")})`;
}
function deltaColor(d: number, span = 0.03): string {
  if (!Number.isFinite(d)) return "#c9c9c1";
  const t = Math.min(1, Math.abs(d) / span);
  return `rgb(${lerp(GREY, d < 0 ? RED : BLUE, t).join(",")})`;
}
function loadingStyle(pct: number | null | undefined, inService: boolean): { color: string; width: number; dash?: number[] } {
  if (!inService) return { color: "#b9b9b2", width: 1, dash: [3, 3] };
  if (pct === null || pct === undefined) return { color: "#c4c4bc", width: 1 };
  if (pct > 100) return { color: "#b3261e", width: 3 };
  if (pct > 90) return { color: "#d9772b", width: 2.2 };
  if (pct > 70) return { color: "#c9a227", width: 1.6 };
  return { color: "#a9a9a1", width: 1.1 };
}

export type ColorMode = "voltage" | "delta" | "kind";
export type Selection = { type: "bus"; id: number } | { type: "branch"; index: number } | null;

export interface Scene {
  net: NetworkDoc;
  layout: Layout;
  result: PowerFlowResult | null;
  busRes: Map<number, BusResult>;
  baseRes: Map<number, BusResult>;
  colorMode: ColorMode;
  selection: Selection;
  transform: { x: number; y: number; k: number };
  genBuses: Set<number>;
  loadBuses: Set<number>;
  /** Write flows, loadings and voltages where there is room. */
  values: boolean;
}

/** Draws what is in view: SVG elements, with the size of the drawing. */
export type DrawFigure = () => { width: number; height: number; drawing: string };

/** The part of a canvas context the diagram needs. */
export type Pen = Pick<
  CanvasRenderingContext2D,
  "beginPath" | "moveTo" | "lineTo" | "arc" | "rect" | "stroke" | "fill" | "fillText" | "setLineDash" | "strokeStyle" | "fillStyle" | "lineWidth" | "font"
>;

/** Draws the network on a canvas, or as SVG, in a view of `w` by `h`. */
export function drawNetwork(ctx: Pen, { net, layout, result, busRes, baseRes, colorMode, selection, transform, genBuses, loadBuses, values }: Scene, w: number, h: number) {
  const { x: tx, y: ty, k } = transform;
  const P = (id: number) => {
    const p = layout.get(id);
    return p ? [p.x * k + tx, p.y * k + ty] : null;
  };
  const big = net.buses.length > 800;

  // branches: draw normal first, then stressed on top
  const order = net.branches.map((b, i) => ({ b, i, r: result?.branches?.[i] }));
  order.sort((a, z) => (a.r?.loading_percent ?? 0) - (z.r?.loading_percent ?? 0));
  for (const { b, i, r } of order) {
    const a = P(b.from);
    const c = P(b.to);
    if (!a || !c) continue;
    const st = loadingStyle(r?.loading_percent, b.in_service !== false);
    const sel = selection?.type === "branch" && selection.index === i;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(c[0], c[1]);
    ctx.setLineDash(st.dash ?? []);
    ctx.strokeStyle = sel ? "#1b1d1f" : st.color;
    ctx.lineWidth = sel ? st.width + 2 : big ? Math.max(0.6, st.width * 0.7) : st.width;
    ctx.stroke();
    if (b.kind === "transformer" && k > 1.4 && !big) {
      const mx = (a[0] + c[0]) / 2;
      const my = (a[1] + c[1]) / 2;
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = sel ? "#1b1d1f" : st.color;
      ctx.beginPath();
      ctx.arc(mx - 2, my, 3, 0, 2 * Math.PI);
      ctx.arc(mx + 2, my, 3, 0, 2 * Math.PI);
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);

  // buses
  const labels: Label[] = [];
  const r0 = big ? Math.max(1.6, Math.min(5, 1.4 * Math.sqrt(k))) : Math.max(3, Math.min(9, 3.2 * Math.sqrt(k)));
  for (const bus of net.buses) {
    const p = P(bus.id);
    if (!p || p[0] < -20 || p[1] < -20 || p[0] > w + 20 || p[1] > h + 20) continue;
    const res = busRes.get(bus.id);
    let fill = "#c9c9c1";
    if (colorMode === "voltage" && res) fill = voltageColor(res.vm_pu, bus.vm_min_pu ?? 0.94, bus.vm_max_pu ?? 1.06);
    if (colorMode === "delta" && res) {
      const base = baseRes.get(bus.id);
      fill = base ? deltaColor(res.vm_pu - base.vm_pu) : "#c9c9c1";
    }
    if (colorMode === "kind") fill = bus.kind === "slack" ? "#1b1d1f" : genBuses.has(bus.id) ? "#0d5ea6" : loadBuses.has(bus.id) ? "#d9853b" : "#a9a9a1";
    const violated = res && ((bus.vm_min_pu != null && res.vm_pu < bus.vm_min_pu - 1e-9) || (bus.vm_max_pu != null && res.vm_pu > bus.vm_max_pu + 1e-9));
    const sel = selection?.type === "bus" && selection.id === bus.id;
    const r = bus.kind === "slack" ? r0 * 1.3 : r0;
    ctx.beginPath();
    if (genBuses.has(bus.id) || bus.kind === "slack") ctx.rect(p[0] - r, p[1] - r, 2 * r, 2 * r);
    else ctx.arc(p[0], p[1], r, 0, 2 * Math.PI);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = sel ? 2.4 : violated ? 1.8 : 0.8;
    ctx.strokeStyle = sel ? "#1b1d1f" : violated ? "#b3261e" : "#ffffff";
    ctx.stroke();
    if (sel && big) {
      // The bus itself is a dot of a few pixels.
      ctx.beginPath();
      ctx.arc(p[0], p[1], r + 6, 0, 2 * Math.PI);
      ctx.stroke();
    }
    if (!big && k > 0.9) labels.push({ text: String(bus.id), x: p[0] + r + 2, y: p[1] - r - 1, color: "#1b1d1f", needed: true });
    // Where the numbers would only cover each other, the diagram stays without.
    if (!big && values && res && k > 1.7) labels.push({ text: res.vm_pu.toFixed(3), x: p[0] + r + 2, y: p[1] + r + 9, color: violated ? "#b3261e" : "#4d5156" });
  }

  if (values && !big && k > 3) {
    for (const { b, r } of order.reverse()) {
      const [a, c] = [P(b.from), P(b.to)];
      if (!a || !c || !r || b.in_service === false) continue;
      const length = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (length < MIN_LABELLED) continue;
      const color = (r.loading_percent ?? 0) > 100 ? "#b3261e" : "#4d5156";
      if (Math.abs(r.p_from_mw) >= 0.005) arrow(ctx, r.p_from_mw > 0 ? a : c, r.p_from_mw > 0 ? c : a, length, color);
      const flow = `${Math.abs(r.p_from_mw).toFixed(Math.abs(r.p_from_mw) < 1 ? 2 : Math.abs(r.p_from_mw) < 10 ? 1 : 0)} MW${r.loading_percent == null ? "" : ` ${r.loading_percent.toFixed(0)}%`}`;
      // The middle of a transformer has its symbol.
      const at = b.kind === "transformer" ? [0.68, 0.32] : [0.5, 0.62, 0.38];
      const places = at.map((t) => [a[0] + t * (c[0] - a[0]) - (flow.length * CHAR) / 2, a[1] + t * (c[1] - a[1]) + 3]);
      labels.push({ text: flow, x: places[0][0], y: places[0][1], color, others: places.slice(1) });
    }
  }
  write(ctx, labels, w, h);
}

/** Pixels between two buses from which the flow fits on the line. */
const MIN_LABELLED = 84;
/** Width and height of a character of the labels. */
const CHAR = 6;
const LINE = 11;

interface Label {
  text: string;
  x: number;
  y: number;
  color: string;
  /** Written even over another one. */
  needed?: boolean;
  /** Where else it may go if there is something in its place. */
  others?: number[][];
}

/** The direction of the active power, at a third of the line, clear of the label in the middle. */
function arrow(ctx: Pen, from: number[], to: number[], length: number, color: string) {
  const [ux, uy] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
  const at = Math.min(length * 0.2, 26);
  const [x, y] = [from[0] + ux * at, from[1] + uy * at];
  ctx.beginPath();
  ctx.moveTo(x + 5 * ux, y + 5 * uy);
  ctx.lineTo(x - 3 * ux - 3.5 * uy, y - 3 * uy + 3.5 * ux);
  ctx.lineTo(x - 3 * ux + 3.5 * uy, y - 3 * uy - 3.5 * ux);
  ctx.fillStyle = color;
  ctx.fill();
}

/** Writes the labels in this order, without those that would cover an earlier one. */
function write(ctx: Pen, labels: Label[], w: number, h: number) {
  const taken: number[][] = [];
  ctx.font = "10px IBM Plex Mono";
  for (const { text, color, needed, others = [], ...first } of labels) {
    const boxAt = ([x, y]: number[]) => [x - 1, y - LINE + 2, x + text.length * CHAR + 1, y + 2];
    const free = (box: number[]) => needed || !taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1]);
    const place = [[first.x, first.y], ...others].find((p) => free(boxAt(p)));
    if (!place) continue;
    const [x, y] = place;
    const box = boxAt(place);
    if (box[2] < 0 || box[3] < 0 || box[0] > w || box[1] > h) continue;
    taken.push(box);
    if (!needed) {
      ctx.beginPath();
      ctx.rect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
      ctx.fillStyle = "#fbfcfd";
      ctx.fill();
    }
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }
}

/* ───────────── the same drawing as SVG ───────────── */

const n = (v: number) => String(Math.round(v * 100) / 100);
const text = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Writes the canvas calls of `drawNetwork` as SVG elements. Arcs are always whole circles. */
export class SvgPen implements Pen {
  strokeStyle: Pen["strokeStyle"] = "#000";
  fillStyle: Pen["fillStyle"] = "#000";
  lineWidth = 1;
  font = "";
  private out: string[] = [];
  private path = "";
  private dash: number[] = [];

  beginPath() {
    this.path = "";
  }
  moveTo(x: number, y: number) {
    this.path += `M${n(x)} ${n(y)}`;
  }
  lineTo(x: number, y: number) {
    this.path += `L${n(x)} ${n(y)}`;
  }
  arc(x: number, y: number, r: number) {
    this.path += `M${n(x + r)} ${n(y)}A${n(r)} ${n(r)} 0 1 1 ${n(x - r)} ${n(y)}A${n(r)} ${n(r)} 0 1 1 ${n(x + r)} ${n(y)}Z`;
  }
  rect(x: number, y: number, w: number, h: number) {
    this.path += `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`;
  }
  setLineDash(dash: Iterable<number>) {
    this.dash = [...dash];
  }
  stroke() {
    const dash = this.dash.length ? ` stroke-dasharray="${this.dash.join(" ")}"` : "";
    this.out.push(`<path d="${this.path}" fill="none" stroke="${this.strokeStyle}" stroke-width="${n(this.lineWidth)}"${dash}/>`);
  }
  fill() {
    this.out.push(`<path d="${this.path}" fill="${this.fillStyle}"/>`);
  }
  fillText(s: string, x: number, y: number) {
    this.out.push(`<text x="${n(x)}" y="${n(y)}" font-size="${parseFloat(this.font) || 10}" fill="${this.fillStyle}">${text(s)}</text>`);
  }
  toString() {
    return this.out.join("");
  }
}

export const LEGEND_HEIGHT = 44;

/** The legend of the diagram, on two lines from height `y`. */
export function legendSvg(mode: ColorMode, y: number): string {
  const label = (x: number, line: number, s: string) => `<text x="${x}" y="${y + 18 + line * 18}" font-size="11" fill="#4d5156">${text(s)}</text>`;
  const out: string[] = [];
  if (mode === "kind") {
    const kinds: [string, string, boolean][] = [["#1b1d1f", "slack", true], ["#0d5ea6", "generator", true], ["#d9853b", "load", false], ["#a9a9a1", "other", false]];
    kinds.forEach(([color, name, square], i) => {
      const x = 8 + i * 84;
      out.push(square ? `<rect x="${x}" y="${y + 10}" width="8" height="8" fill="${color}"/>` : `<circle cx="${x + 4}" cy="${y + 14}" r="4" fill="${color}"/>`, label(x + 14, 0, name));
    });
  } else {
    const [low, high] = mode === "voltage" ? ["0.94", "1.06 pu"] : ["-0.03", "+0.03 pu"];
    const stops = [RED, GREY, BLUE].map((c, i) => `<stop offset="${i / 2}" stop-color="rgb(${c.join(",")})"/>`).join("");
    out.push(
      `<defs><linearGradient id="of-scale">${stops}</linearGradient></defs><rect x="142" y="${y + 9}" width="120" height="9" fill="url(#of-scale)"/>`,
      label(8, 0, mode === "voltage" ? "bus voltage" : "voltage change"),
      label(108, 0, low),
      label(268, 0, high),
    );
  }
  const classes: [number | null, boolean, string][] = [[0, true, "below 70%"], [80, true, "70 to 90%"], [95, true, "90 to 100%"], [120, true, "over 100%"], [null, false, "out of service"]];
  out.push(label(8, 1, "branch loading"));
  classes.forEach(([loading, inService, name], i) => {
    const style = loadingStyle(loading, inService);
    const x = 100 + i * 96;
    out.push(`<path d="M${x} ${y + 32}h16" stroke="${style.color}" stroke-width="${style.width}"${style.dash ? ` stroke-dasharray="${style.dash.join(" ")}"` : ""}/>`, label(x + 21, 1, name));
  });
  return out.join("");
}
