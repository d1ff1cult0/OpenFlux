/** Search over the pages of the site, in the browser: the index is small, and what is typed goes nowhere. */

export interface Entry {
  href: string;
  title: string;
  kind: string;
  /** The title in other words, which counts a little less. */
  also?: string;
  text: string;
  /** What people type who need this page, and that is not on it. */
  words?: string;
  /** Headings with their anchors. */
  sections?: [title: string, id: string][];
}

export interface Hit {
  entry: Entry;
  /** The heading that matches better than the title or the summary. */
  section?: [title: string, id: string];
}

/** What has more than one name or spelling in this field, and one word for it. */
const NAMES: [RegExp, string][] = [
  // Before "power flow", which is a part of it.
  [/\bopf\b|\boptimal (?:power|load)[ -]?flows?\b/g, "optimalpowerflow"],
  [/\b(?:power|load)[ -]?flows?\b/g, "powerflow"],
  [/\bper[ -]unit\b|\bpu\b/g, "perunit"],
  [/\by[ -]?bus\b|\b(?:bus )?admittance matri(?:x|ces)\b/g, "ybus"],
  [/\bn[ -]?1\b|\bcontingenc(?:y|ies)\b/g, "n1"],
  [/\bn[ -]?2\b/g, "n2"],
  [/\bshort[ -]circuits?\b|\bfaults?\b/g, "shortcircuit"],
  [/\btransient stability\b|\bswing (?:equation|curve)s?\b|\bequal[ -]areas?\b|\b(?:critical )?clearing times?\b/g, "transientstability"],
  [/\bpv[ -]curves?\b|\bvoltage (?:collapse|stability)\b|\bmaximum loading\b|\bnose curves?\b/g, "pvcurve"],
  [/\bnewton(?:[ -]raphson)?\b/g, "newtonraphson"],
  [/\b(?:(?:day[ -]ahead|spot) )?(?:electricity|power|energy) prices?\b|\b(?:day[ -]ahead|spot) prices?\b/g, "electricityprice"],
  [/\bpss[ /®-]?e\b/g, "psse"],
  [/\bamp(?:s|eres?)?\b/g, "ampere"],
  [/\b(?:3|three)[ -]?phases?\b/g, "threephase"],
  [/\b(?:wye|star)\b/g, "star"],
];
/** Where somebody goes who asks for only this: the tool that does it, before all pages about it. */
const MAIN: Record<string, string> = { powerflow: "/engineer/grid", n1: "/engineer/lab", n2: "/engineer/lab", pvcurve: "/engineer/lab", psse: "/engineer/convert", electricityprice: "/explore/prices" };
const FILLER = new Set(["a", "an", "and", "at", "by", "for", "how", "in", "is", "of", "on", "the", "to", "what", "with", "calculate", "calculation", "i", "my", "own", "your", "do", "does", "can", "much", "many", "me"]);

const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
const words = (text: string) => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** The words of a text, and the one word for every name in it. */
function wordsOf(text: string): string[] {
  const t = plain(text);
  return [...words(t), ...NAMES.flatMap(([name, word]) => (t.search(name) >= 0 ? [word] : []))];
}

/** Words to look for: names as one word, so "load flow" finds "power flow", and no words that say nothing. */
export function terms(query: string): string[] {
  const all = words(NAMES.reduce((t, [name, word]) => t.replace(name, ` ${word} `), plain(query)));
  const useful = all.filter((w) => !FILLER.has(w));
  return [...new Set(useful.length ? useful : all)];
}

/** How well a word is found: at the start of one, or inside one if it is long enough to mean something. */
function found(term: string, among: string[]): number {
  if (among.includes(term)) return 3;
  if (among.some((w) => w.startsWith(term))) return 2;
  return term.length > 3 && among.some((w) => w.includes(term)) ? 1 : 0;
}

export type Index = { entry: Entry; title: string[]; also: string[]; words: string[]; text: string[]; sections: string[][] }[];

export const prepare = (entries: Entry[]): Index =>
  entries.map((entry) => ({ entry, title: wordsOf(entry.title), also: wordsOf(entry.also ?? ""), words: wordsOf(entry.words ?? ""), text: wordsOf(`${entry.text} ${entry.kind}`), sections: (entry.sections ?? []).map(([title]) => wordsOf(title)) }));

/** Pages with all words, the best first. */
export function search(index: Index, query: string, most = 12): Hit[] {
  return rank(index, terms(query), (missed) => missed === 0).slice(0, most);
}

/** For a query that no page has all words of: the pages with most of them. */
export function near(index: Index, query: string, most = 6): Hit[] {
  const wanted = terms(query);
  return rank(index, wanted, (missed) => missed < wanted.length).slice(0, most);
}

/** For an address that does not exist: the pages closest to its last part, or else to the part before. */
export function guess(index: Index, path: string, most = 5): Entry[] {
  for (const part of path.split("/").filter(Boolean).reverse()) {
    const query = part.replace(/%[0-9a-f]{0,2}|\.\w+$|[-_+]/gi, " ");
    const hits = search(index, query, most);
    const all = hits.length ? hits : near(index, query, most);
    if (all.length) return all.map((h) => h.entry);
  }
  return [];
}

function rank(index: Index, wanted: string[], enough: (missed: number) => boolean): Hit[] {
  if (!wanted.length) return [];
  const hits = index.flatMap(({ entry, title, also, words: extra, text, sections }) => {
    let score = 0;
    let missed = 0;
    const perSection = sections.map(() => 0);
    let elsewhere = false;
    for (const term of wanted) {
      const inTitle = Math.max(10 * found(term, title), 8 * found(term, also));
      const inText = Math.max(3 * found(term, text), 5 * found(term, extra));
      let inSections = 0;
      sections.forEach((s, i) => {
        const x = 4 * found(term, s);
        perSection[i] += x;
        inSections = Math.max(inSections, x);
      });
      const best = Math.max(inTitle, inText, inSections);
      if (!best) missed++;
      if (!best) continue;
      if (inSections === best) elsewhere = true;
      score += best;
    }
    if (!enough(missed)) return [];
    // With as good a match, first what does it and then what explains it. A short title says more with the same word.
    score += entry.kind === "Tool" || entry.kind === "Calculator" ? 3 : 0;
    score += 2 / words(entry.title).length;
    const top = perSection.indexOf(Math.max(...perSection));
    return [{ score, missed, hit: { entry, ...(elsewhere && top >= 0 && { section: entry.sections![top] }) } }];
  });
  const main = wanted.length === 1 ? MAIN[wanted[0]] : undefined;
  return hits
    .sort((a, b) => Number(b.hit.entry.href === main) - Number(a.hit.entry.href === main) || a.missed - b.missed || b.score - a.score)
    .map((h) => h.hit);
}
