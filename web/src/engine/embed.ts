/**
 * The HTML that shows a network on another page: of the library, or, with `fragment`, the network that is
 * in it (sharedNetwork.ts). `query` is that of the workbench: `out` and `load`.
 */
export function embedCode({ site, caseId, fragment, title, query }: { site: string; caseId?: string; fragment?: string; title: string; query?: string }): string {
  const address = embedPath({ caseId, fragment, query }).replaceAll("&", "&amp;");
  return `<iframe src="${site}${address}" title="${title}, interactive power flow" width="100%" height="620" style="border:0" loading="lazy"></iframe>`;
}

export const embedPath = ({ caseId, fragment, query }: { caseId?: string; fragment?: string; query?: string }): string =>
  `/embed/${fragment ? "own" : caseId}${query ? `?${query}` : ""}${fragment ? `#${fragment}` : ""}`;

/** The part of a copied link that holds a network of one's own; null if there is none. Only the characters such a link has. */
export const fragmentOf = (link: string): string | null => /#(network=[\w-]+(?:&at=[\d_-]+)?)\s*$/.exec(link)?.[1] ?? null;
