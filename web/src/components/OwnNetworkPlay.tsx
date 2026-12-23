"use client";

import { useEffect, useState } from "react";
import { readNetworkFile } from "@/engine/client";
import { parseGridQuery } from "@/engine/gridLink";
import { PLAY_BUSES, placeNetwork, type Placing } from "@/engine/placing";
import { placesIn, unpackNetwork, unpackPlaces } from "@/engine/sharedNetwork";
import type { NetworkDoc } from "@/engine/types";
import { NetworkPlay } from "./NetworkPlay";

interface Opened {
  network: NetworkDoc;
  placing: Placing;
  fragment: string;
  outages: number[];
  load?: number;
}

async function open({ hash, search }: Location): Promise<Opened> {
  const text = await unpackNetwork(hash).catch(() => null);
  if (!text) throw new Error("There is no network in this address, or part of it is missing. Copy the code again.");
  // The engine reads it like a file, which checks it.
  const { network } = await readNetworkFile(new File([text], "network.json"));
  if (network.buses.length > PLAY_BUSES) throw new Error(`This view is for networks of up to ${PLAY_BUSES} buses.`);
  const query = new URLSearchParams(search);
  const { outages = [], loadScale } = parseGridQuery((name) => query.get(name) ?? undefined);
  const placing = placeNetwork(network, unpackPlaces(placesIn(hash), network) ?? undefined);
  return { network, placing, fragment: hash.slice(1), outages: [...new Set(outages)].filter((k) => placing.branches[k - 1]?.on), load: loadScale };
}

/** The network in the address, to play with. */
export function OwnNetworkPlay({ site }: { site: string }) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    open(window.location)
      .then((o) => !stale && setOpened(o))
      .catch((e: Error) => !stale && setError(e.message));
    return () => {
      stale = true;
    };
  }, []);
  if (error) return <p role="alert">{error}</p>;
  if (!opened) return <p>Loading the network…</p>;
  const { network, placing, fragment, outages, load } = opened;
  return <NetworkPlay own={{ network, fragment }} title={network.name || "Network"} placing={placing} balance={false} outages={outages} load={load} embedded site={site} />;
}
