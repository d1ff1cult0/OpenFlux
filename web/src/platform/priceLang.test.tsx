import { describe, expect, it } from "vitest";
import { pricesIn } from "../app/explore/prices/format";
import { OPEN_PRICE_ZONES } from "./catalog";
import { englishPath, languageAlternates, homeBatteryPaths, localPricePaths, zoneIn } from "./priceLang";
import { PRICE_TEXTS } from "./priceTexts";

const be = OPEN_PRICE_ZONES[0];

describe("prices in other languages", () => {
  it("has an address per language, which leads back to the English page", () => {
    expect(localPricePaths).toHaveLength(8);
    expect(languageAlternates(be)).toEqual({ en: "/explore/prices/be", nl: "/nl/stroomprijs/be", fr: "/fr/prix-electricite/be", "x-default": "/explore/prices/be" });
    expect(englishPath("/fr/prix-electricite/ch")).toBe("/explore/prices/ch");
    for (const path of homeBatteryPaths) expect(englishPath(path)).toBe("/explore/battery");
    expect(englishPath("/learn/guides")).toBe("/learn/guides");
    expect(zoneIn("nl", "pl")).toBeUndefined();
  });

  it("writes numbers and days as the language does", () => {
    expect(pricesIn("nl").euro(-1234.5)).toBe("−1234,50");
    expect(pricesIn("en").cents(87.6)).toBe("8.76");
    expect(pricesIn("de").dayName("2026-12-27")).toBe("Sonntag, 27. Dezember");
    expect(pricesIn("fr").sentence(pricesIn("fr").dayName("2026-12-27"))).toBe("Dimanche 27 décembre");
    expect(pricesIn("nl").hour("02:00 again")).toBe("02:00 (2e keer)");
  });

  it("has titles that fit in search results", () => {
    for (const [lang, name] of [["nl", "Nederland"], ["de", "Deutschland"], ["de", "Österreich"], ["fr", "Belgique"]] as const) expect(PRICE_TEXTS[lang].title(name).length).toBeLessThanOrEqual(60);
  });
});
