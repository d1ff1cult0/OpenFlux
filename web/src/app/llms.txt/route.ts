import { listCourses } from "@/learn/store";
import { PILLARS, REPO_URL, SITE_URL } from "@/site";

export const dynamic = "force-static";

/** An overview for language models and other readers of plain text (https://llmstxt.org). */
export function GET() {
  const link = (href: string, label: string, about: string) => `- [${label}](${href.startsWith("/") ? SITE_URL + href : href}): ${about}`;
  const tools = PILLARS.filter((p) => p.id !== "learn").flatMap((p) => p.items.filter((x) => !x.planned));
  const text = `# OpenFlux

> Free, open-source (Apache-2.0) steady-state power-system analysis: AC and DC power flow, N-1 and N-2 outage screening, maximum loading (PV curves), load profiles, PTDF and LODF. It runs in the browser, as a command, as a Python package and as an MCP server for AI assistants, and reads MATPOWER, PSS/E RAW and pandapower JSON files.

The Python package is installed as \`openflux-engine\` and imported as \`openflux\`; \`openflux\` on PyPI is an unrelated project. Its engine does no optimal power flow, unit commitment, dynamics or unbalanced networks. For small systems, calculators on the website do short circuits (by the classical method of textbooks, not IEC 60909), the critical clearing time of one machine, economic dispatch and locational marginal prices (DC optimal power flow).

## Use it

${link(`${REPO_URL}/blob/main/crates/openflux-python/README.md`, "Python package", "Installation, functions, pandapower and PyPSA.")}
${link(`${REPO_URL}/blob/main/crates/openflux-cli/README.md`, "Command and MCP server", "All commands, and the tools for AI assistants.")}
${link(`${REPO_URL}/blob/main/spec/formats.md`, "File formats", "Network, request and result documents, and how MATPOWER, PSS/E and pandapower files are read.")}
${tools.map((x) => link(x.href, x.label, x.summary)).join("\n")}
${listCourses()
  .filter((c) => c.meta.visibility === "public")
  .map((c) => `\n## ${c.meta.title}\n\n${c.meta.chapters.map((x) => link(`/learn/${c.meta.id}/${x.id}`, x.title, x.summary ?? "")).join("\n")}`)
  .join("\n")}
`;
  return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
