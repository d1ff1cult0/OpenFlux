/** The results of a power flow as tables for a report in LaTeX. */

import { busNames } from "./names";
import type { NetworkDoc, PowerFlowResult } from "./types";

/** Longer tables may break over pages. */
const PAGE = 40;

const SPECIAL: Record<string, string> = { "\\": "\\textbackslash{}", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}" };
/** Text as LaTeX prints it. Control characters, such as a line end that would end a comment, become spaces. */
export const escapeLatex = (text: string) => text.replace(/\p{Cc}+/gu, " ").replace(/[\\~^&%$#_{}]/g, (c) => SPECIAL[c] ?? `\\${c}`);

/** A number with a real minus sign, and no "-0.0". */
function number(value: number | null | undefined, digits: number): string {
  if (value == null || !Number.isFinite(value)) return "--";
  const text = value.toFixed(digits);
  if (Number(text) === 0) return (0).toFixed(digits);
  return text.startsWith("-") ? `$-$${text.slice(1)}` : text;
}

interface Column {
  head: string;
  /** For the line with units. */
  unit?: string;
  left?: boolean;
}

function table(label: string, caption: string, columns: Column[], rows: string[][]): string {
  const layout = columns.map((c) => (c.left ? "l" : "r")).join("");
  const line = (cells: string[]) => `    ${cells.join(" & ")} \\\\`;
  const head = [line(columns.map((c) => c.head)), line(columns.map((c) => (c.unit ? `(${c.unit})` : "")))];
  if (rows.length > PAGE)
    return [
      `\\begin{longtable}{${layout}}`,
      `    \\caption{${caption}}\\label{${label}} \\\\`,
      "    \\toprule",
      ...head,
      "    \\midrule",
      "    \\endfirsthead",
      "    \\toprule",
      ...head,
      "    \\midrule",
      "    \\endhead",
      "    \\bottomrule",
      "    \\endfoot",
      ...rows.map(line),
      "\\end{longtable}",
    ].join("\n");
  return [
    "\\begin{table}[htbp]",
    "  \\centering",
    `  \\caption{${caption}}`,
    `  \\label{${label}}`,
    `  \\begin{tabular}{${layout}}`,
    "    \\toprule",
    ...head,
    "    \\midrule",
    ...rows.map(line),
    "    \\bottomrule",
    "  \\end{tabular}",
    "\\end{table}",
  ].join("\n");
}

/** Bus and branch tables of a solved power flow. A DC power flow has no voltage magnitudes or reactive power, so they are left out. */
export function latexTables(net: NetworkDoc, result: PowerFlowResult, method: "ac" | "dc", source?: string): string {
  const ac = method === "ac";
  const names = busNames(net);
  const buses = result.buses ?? [];
  const branches = result.branches ?? [];
  const rated = branches.some((b) => b.loading_percent != null);
  const of = `${escapeLatex(net.name || "The network")}, ${ac ? "AC" : "DC"} power flow`;

  const busColumns: Column[] = [
    { head: "Bus" },
    ...(names.size ? [{ head: "Name", left: true }] : []),
    ...(ac ? [{ head: "$|V|$", unit: "pu" }] : []),
    { head: "$\\delta$", unit: "deg" },
    { head: "$P$", unit: "MW" },
    ...(ac ? [{ head: "$Q$", unit: "Mvar" }] : []),
  ];
  const busRows = buses.map((b) => [
    String(b.id),
    ...(names.size ? [escapeLatex(names.get(b.id) ?? "")] : []),
    ...(ac ? [number(b.vm_pu, 4)] : []),
    number(b.va_deg, 2),
    number(b.p_injection_mw, 2),
    ...(ac ? [number(b.q_injection_mvar, 2)] : []),
  ]);

  const branchColumns: Column[] = [
    { head: "From" },
    { head: "To" },
    { head: "$P$", unit: "MW" },
    ...(ac ? [{ head: "$Q$", unit: "Mvar" }, { head: "Losses", unit: "MW" }] : []),
    ...(rated ? [{ head: "Loading", unit: "\\%" }] : []),
  ];
  const branchRows = branches.map((b) => {
    const flow = [number(b.p_from_mw, 2), ...(ac ? [number(b.q_from_mvar, 2), number(b.p_loss_mw, 3)] : [])];
    // Out of service: no flow to report.
    const cells = b.in_service ? flow : ["out", ...flow.slice(1).map(() => "--")];
    return [String(b.from), String(b.to), ...cells, ...(rated ? [number(b.in_service ? b.loading_percent : null, 1)] : [])];
  });

  const version = result.reproducibility ? ` ${result.reproducibility.engine_version}` : "";
  const long = Math.max(buses.length, branches.length) > PAGE;
  return [
    `% ${of}, solved with OpenFlux${version} (https://openflux.eu)`,
    ...(source ? [`% Network: ${escapeLatex(source)}`] : []),
    `% In the preamble: \\usepackage{booktabs}${long ? " \\usepackage{longtable}" : ""}`,
    "",
    table("tab:buses", `Voltages and injected power at the buses. ${of}.`, busColumns, busRows),
    "",
    table("tab:branches", `Flows into the branches at the end in the first column. ${of}.`, branchColumns, branchRows),
    "",
  ].join("\n");
}
