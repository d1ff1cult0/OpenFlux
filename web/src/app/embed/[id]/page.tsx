import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NetworkPlay } from "@/components/NetworkPlay";
import { parseGridQuery } from "@/engine/gridLink";
import { PLAY_BUSES, placeNetwork, type Placing } from "@/engine/placing";
import { caseIndex, caseNetwork, caseTitle } from "@/platform/caseLibrary";
import { SITE_URL } from "@/site";

type Params = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const find = async (id: string) => (await caseIndex()).find((c) => c.id === id && c.buses <= PLAY_BUSES);

/** The library changes only with a new build, and arranging a network takes a moment. */
const placings = new Map<string, Placing>();

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const c = await find((await params).id);
  if (!c) return { title: "Network not found" };
  // The page of the network is the one to find.
  return { title: `${caseTitle(c)}, interactive`, robots: { index: false }, alternates: { canonical: `/engineer/networks/${c.id}` } };
}

/**
 * One network for an iframe on another site; the only pages that may be framed
 * (next.config.ts). `out` and `load` are those of the workbench.
 */
export default async function EmbedPage({ params, searchParams }: Params) {
  const c = await find((await params).id);
  if (!c) notFound();
  const q = await searchParams;
  const { outages = [], loadScale } = parseGridQuery((name) => (typeof q[name] === "string" ? q[name] : undefined));
  let placing = placings.get(c.id);
  if (!placing) {
    const net = await caseNetwork(c.id);
    if (!net) notFound();
    placings.set(c.id, (placing = placeNetwork(net)));
  }
  const known = [...new Set(outages)].filter((k) => placing.branches[k - 1]?.on);
  return <NetworkPlay caseId={c.id} title={caseTitle(c)} placing={placing} balance={c.dispatch === "balanced"} outages={known} load={loadScale} embedded site={SITE_URL} />;
}
