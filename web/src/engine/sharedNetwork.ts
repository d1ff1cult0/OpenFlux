/**
 * A network of your own in a link. It is packed into the fragment of the address, the part
 * after "#", which browsers do not send to the server.
 */

import { MAX_LINK } from "./current";
import type { Layout } from "./forceLayout";
import type { NetworkDoc } from "./types";

/** How the fragment of an address with a network starts. */
export const SHARED = "#network=";
const NAME = SHARED.slice(1);
/** Far more than a network in a link has; stops a link that unpacks to gigabytes. */
const MAX_TEXT = 1_000_000;

async function through(bytes: BlobPart, stream: CompressionStream | DecompressionStream, limit = Infinity): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error("the network in this link is too large");
    }
    parts.push(value as Uint8Array<ArrayBuffer>);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

/** Where the buses are drawn, in the order of `n.buses`: x and y in tenths, with "_" between all numbers. */
export function packPlaces(layout: Layout, n: NetworkDoc): string | undefined {
  const places = n.buses.map((b) => layout.get(b.id));
  return places.every((p) => p !== undefined) ? places.flatMap((p) => [Math.round(p.x * 10), Math.round(p.y * 10)]).join("_") : undefined;
}

/** The places in `text`; null if they are not of this network. */
export function unpackPlaces(text: string | null | undefined, n: NetworkDoc): Layout | null {
  if (!text || !/^-?\d{1,7}(_-?\d{1,7})*$/.test(text)) return null;
  const at = text.split("_").map((v) => Number(v) / 10);
  return at.length === 2 * n.buses.length ? new Map(n.buses.map((b, i) => [b.id, { x: at[2 * i], y: at[2 * i + 1] }])) : null;
}

/** The part of a fragment that holds places, which also follows a library case: "#at=...". */
export const placesIn = (hash: string): string | undefined => /[#&]at=([\d_-]+)$/.exec(hash)?.[1];

/** The fragment for a link, without "#"; null if the link would be too long to share. The places are left out if only they are too much. */
export async function packNetwork(n: NetworkDoc, places?: string): Promise<string | null> {
  const packed = await through(JSON.stringify(n), new CompressionStream("deflate-raw"));
  if (packed.length > MAX_LINK) return null;
  const text = btoa(String.fromCharCode(...packed)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  if (text.length > MAX_LINK - 100) return null;
  return NAME + text + (places && text.length + places.length <= MAX_LINK - 100 ? `&at=${places}` : "");
}

/** The text of the network in a fragment, or null if there is none. Throws if it cannot be read. */
export async function unpackNetwork(hash: string): Promise<string | null> {
  const fragment = hash.replace(/^#/, "");
  if (!fragment.startsWith(NAME)) return null;
  const text = atob(fragment.slice(NAME.length).replace(/&.*/, "").replaceAll("-", "+").replaceAll("_", "/"));
  const packed = Uint8Array.from(text, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(await through(packed, new DecompressionStream("deflate-raw"), MAX_TEXT));
}
