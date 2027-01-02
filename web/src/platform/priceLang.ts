/** The pages with the prices of a zone exist in English for every zone, and in the languages that are spoken there. */
import { OPEN_PRICE_ZONES, pricePath, zoneOfPath, type Zone } from "./catalog";

export type PriceLang = "en" | "nl" | "de" | "fr";
export type Local = Exclude<PriceLang, "en">;

export const LOCAL_PRICES: Record<Local, { label: string; base: string; zones: Record<string, string> }> = {
  nl: { label: "Nederlands", base: "/nl/stroomprijs", zones: { BE: "België", NL: "Nederland" } },
  de: { label: "Deutsch", base: "/de/strompreis", zones: { "DE-LU": "Deutschland", AT: "Österreich", CH: "Schweiz" } },
  fr: { label: "Français", base: "/fr/prix-electricite", zones: { FR: "France", BE: "Belgique", CH: "Suisse" } },
};
const LOCALS = Object.keys(LOCAL_PRICES) as Local[];

export const isPriceLang = (v: unknown): v is PriceLang => v === "en" || LOCALS.includes(v as Local);

export const pricePathIn = (lang: PriceLang, zone: Zone) => (lang === "en" ? pricePath(zone) : `${LOCAL_PRICES[lang].base}/${zone.code.toLowerCase()}`);
export const zoneName = (lang: PriceLang, zone: Zone) => (lang === "en" ? zone.name : (LOCAL_PRICES[lang].zones[zone.code] ?? zone.name));

/** The zone of an address in a language, if there is a page for it. */
export function zoneIn(lang: PriceLang, name: string): Zone | undefined {
  const zone = zoneOfPath(name);
  return zone && (lang === "en" || zone.code in LOCAL_PRICES[lang].zones) ? zone : undefined;
}

const decoded = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
const plain = (text: string) => decoded(text).normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase().replaceAll(/[^a-z0-9]+/g, "-");

/** The address that was meant by one without a page, such as /explore/prices/BE, .../belgium or .../germany. */
export function meantPath(lang: PriceLang, name: string): string | undefined {
  const wanted = plain(name);
  const zones = OPEN_PRICE_ZONES.filter((z) => zoneIn(lang, z.code.toLowerCase()));
  const named = (match: (names: string[]) => boolean) => zones.filter((z) => match([z.code, z.name, zoneName(lang, z)].map(plain)));
  const exact = named((names) => names.includes(wanted));
  // "germany" is the start of "Germany–Luxembourg"; "denmark" is that of two zones, so of none.
  const found = exact.length ? exact : named((names) => names.some((n) => n.startsWith(`${wanted}-`)));
  return found.length === 1 ? pricePathIn(lang, found[0]!) : undefined;
}

/** The languages in which the prices of a zone are, English first. */
export const langsOf = (zone: Zone): PriceLang[] => ["en", ...LOCALS.filter((l) => zone.code in LOCAL_PRICES[l].zones)];

/** The same page in its other languages, for search engines. */
export const languageAlternates = (zone: Zone): Record<string, string> => ({
  ...Object.fromEntries(langsOf(zone).map((l) => [l, pricePathIn(l, zone)])),
  "x-default": pricePath(zone),
});

export const localPricePaths = LOCALS.flatMap((l) => OPEN_PRICE_ZONES.filter((z) => z.code in LOCAL_PRICES[l].zones).map((z) => pricePathIn(l, z)));

/** The pages on a battery at home with a dynamic tariff, one per language, for the zones of LOCAL_PRICES. */
export const HOME_BATTERY: Record<Local, string> = { nl: "/nl/thuisbatterij", de: "/de/heimspeicher", fr: "/fr/batterie-domestique" };
export const homeBatteryPaths = Object.values(HOME_BATTERY);

/** The English address of a page in another language, to find its place in the menus. */
export function englishPath(path: string): string {
  if (homeBatteryPaths.includes(path)) return "/explore/battery";
  const lang = LOCALS.find((l) => path.startsWith(`${LOCAL_PRICES[l].base}/`));
  return lang ? `/explore/prices/${path.slice(LOCAL_PRICES[lang].base.length + 1)}` : path;
}
