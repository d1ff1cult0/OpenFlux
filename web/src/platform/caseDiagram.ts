import { finishSvg } from "@/components/chartImage";
import { networkDiagram } from "@/engine/networkDiagram";
import type { NetworkDoc } from "@/engine/types";
import { caseLicence, caseTitle, type CaseMeta } from "./caseLibrary";
import { casePlacing } from "./casePlacing";

/** The diagram of a test network for a report or a slide, with its credit. */
export function caseDiagram(meta: CaseMeta, net: NetworkDoc): { svg: string; width: number; height: number } {
  const loads = new Set(net.loads.filter((l) => l.in_service !== false && (l.p_mw !== 0 || l.q_mvar)).map((l) => l.bus));
  const { svg, width, height } = networkDiagram(casePlacing(meta.id, net), loads);
  const licence = caseLicence(meta);
  // Without the address and commit of the source, which are on the page of the network.
  const data = licence.attribution.join("; ").replace(/ \([^)]*@[^)]*\)/, "");
  const credit = `${caseTitle(meta)}. Data: ${data} (${licence.name}). Places calculated, not geographical. Figure: OpenFlux, openflux.eu`;
  return { width, ...finishSvg(svg, width, height, `Diagram of the ${caseTitle(meta)}`, credit) };
}
