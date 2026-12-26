import { PRINT_BUSES } from "@/engine/networkDiagram";
import { caseDiagram } from "@/platform/caseDiagram";
import { caseIndex, caseNetwork } from "@/platform/caseLibrary";

export const dynamic = "force-static";
export const dynamicParams = false;

export async function generateStaticParams() {
  return (await caseIndex()).filter((c) => c.buses <= PRINT_BUSES).map(({ id }) => ({ id }));
}

/** The diagram of a test network as a file. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const meta = (await caseIndex()).find((c) => c.id === id);
  const net = await caseNetwork(id);
  if (!meta || !net) return new Response("Network not found", { status: 404 });
  return new Response(caseDiagram(meta, net).svg, { headers: { "Content-Type": "image/svg+xml; charset=utf-8" } });
}
