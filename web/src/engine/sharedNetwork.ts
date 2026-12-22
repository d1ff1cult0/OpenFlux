/**
 * A network of your own in a link. It is packed into the fragment of the address, the part
 * after "#", which browsers do not send to the server.
 */

import { MAX_LINK } from "./current";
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

/** The fragment for a link, without "#"; null if the link would be too long to share. */
export async function packNetwork(n: NetworkDoc): Promise<string | null> {
  const packed = await through(JSON.stringify(n), new CompressionStream("deflate-raw"));
  if (packed.length > MAX_LINK) return null;
  const text = btoa(String.fromCharCode(...packed)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  return text.length > MAX_LINK - 100 ? null : NAME + text;
}

/** The text of the network in a fragment, or null if there is none. Throws if it cannot be read. */
export async function unpackNetwork(hash: string): Promise<string | null> {
  const fragment = hash.replace(/^#/, "");
  if (!fragment.startsWith(NAME)) return null;
  const text = atob(fragment.slice(NAME.length).replaceAll("-", "+").replaceAll("_", "/"));
  const packed = Uint8Array.from(text, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(await through(packed, new DecompressionStream("deflate-raw"), MAX_TEXT));
}
