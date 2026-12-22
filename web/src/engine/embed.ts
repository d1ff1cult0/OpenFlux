/** The HTML that shows a network of the library on another page. `query` is that of the workbench: `out` and `load`. */
export function embedCode({ site, caseId, title, query }: { site: string; caseId: string; title: string; query?: string }): string {
  return `<iframe src="${site}/embed/${caseId}${query ? `?${query.replaceAll("&", "&amp;")}` : ""}" title="${title}, interactive power flow" width="100%" height="620" style="border:0" loading="lazy"></iframe>`;
}
