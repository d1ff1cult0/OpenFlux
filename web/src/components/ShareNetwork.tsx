"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { ownPage, PrintCalculation } from "./ShareValues";
import { readNetworkFile } from "@/engine/client";
import { packNetwork, SHARED, unpackNetwork } from "@/engine/sharedNetwork";
import type { NetworkDoc } from "@/engine/types";

/** Opens the network in the address, from the workbench or from a link that someone shared. `null` if it cannot be read. */
export function useSharedNetwork(open: (network: NetworkDoc | null, settings: URLSearchParams) => void) {
  const read = useEffectEvent(async () => {
    if (!window.location.hash.startsWith(SHARED)) return;
    const network = await unpackNetwork(window.location.hash)
      .then((json) => readNetworkFile(new File([json!], "network.json")))
      .then((file) => file.network)
      .catch(() => null);
    open(network, new URLSearchParams(window.location.search));
  });
  useEffect(() => {
    void read();
    // Another link pasted in the same tab changes only this part of the address.
    const changed = () => void read();
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
}

/** Copies a link to this page with the network in it. The network stays out of the requests to the server. */
export function CopyLink({ network, settings = {} }: { network: () => NetworkDoc; settings?: Record<string, string> }) {
  const [note, setNote] = useState("");
  const copy = async () => {
    const packed = await packNetwork(network()).catch(() => null);
    if (!packed) return setNote("Too large for a link");
    const query = new URLSearchParams(settings).toString();
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${ownPage()}${query && `?${query}`}#${packed}`);
      setNote("Link copied");
    } catch {
      setNote("Your browser blocks copying");
    }
  };
  return (
    <span className="copy-link">
      <button type="button" onClick={() => void copy()} onBlur={() => setNote("")} title="A link to this page with these values in it. They are not sent to this website; whoever has the link can open it.">
        Copy link
      </button>
      <PrintCalculation />
      <span role="status">{note}</span>
    </span>
  );
}
