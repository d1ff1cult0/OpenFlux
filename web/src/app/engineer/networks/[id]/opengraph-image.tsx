import { ImageResponse } from "next/og";
import { fmt } from "@/components/format";
import type { Placing } from "@/engine/placing";
import { caseIndex, caseNetwork, caseTitle } from "@/platform/caseLibrary";
import { casePlacing } from "@/platform/casePlacing";

/** The preview of a shared link: the network itself, with its size. */

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "Diagram of the network, with its number of buses, branches and generators";

const INK = "#16202a";
const PICTURE = { width: 560, height: 534 };

function picture(placing: Placing): string {
  const { viewBox, dot, buses, branches } = placing;
  const at = new Map(buses.map((b) => [b.id, `${b.x} ${b.y}`]));
  const lines = branches.map((b) => `M${at.get(b.from)}L${at.get(b.to)}`).join("");
  const dots = (generator: boolean) =>
    buses
      .filter((b) => b.generator === generator)
      .map((b) => `M${b.x} ${b.y}h0.01`)
      .join("");
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${PICTURE.width}" height="${PICTURE.height}" fill="none" stroke-linecap="round">` +
    `<path d="${lines}" stroke="#8b98a5" stroke-width="${dot / 4}"/>` +
    `<path d="${dots(false)}" stroke="${INK}" stroke-width="${dot}"/>` +
    `<path d="${dots(true)}" stroke="#0d5ea6" stroke-width="${1.5 * dot}"/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

export async function generateStaticParams() {
  return (await caseIndex()).map(({ id }) => ({ id }));
}

export default async function Preview({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const meta = (await caseIndex()).find((c) => c.id === id);
  const net = await caseNetwork(id);
  if (!meta || !net) return new Response("Network not found", { status: 404 });
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", background: INK, color: "#fff" }}>
        <div style={{ width: 552, padding: "64px 0 56px 64px", display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 34, borderLeft: "8px solid #e8b100", paddingLeft: 16 }}>OpenFlux</div>
          <div style={{ fontSize: 60, lineHeight: 1.1, marginTop: 72 }}>{caseTitle(meta)}</div>
          <div style={{ fontSize: 28, lineHeight: 1.4, color: "#c5cdd4", marginTop: 28 }}>
            {`${fmt(net.buses.length, 0)} buses, ${fmt(net.branches.length, 0)} branches, ${fmt(net.generators.length, 0)} generators`}
          </div>
          <div style={{ fontSize: 25, lineHeight: 1.35, color: "#c5cdd4", marginTop: "auto" }}>Data, solved power flow and downloads. Solve it yourself in the browser.</div>
        </div>
        <div style={{ margin: 48, display: "flex", background: "#fff" }}>
          <img src={picture(casePlacing(id, net))} width={PICTURE.width - 24} height={PICTURE.height} alt="" />
        </div>
      </div>
    ),
    size,
  );
}
