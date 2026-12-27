import { PRICE_TEXTS } from "../../../platform/priceTexts";
import type { PriceLang } from "../../../platform/priceLang";
import { parseDay } from "../../../platform/time";

/** A price in €/MWh with two decimals, and a real minus sign. */
export const euro = (v: number, digits = 2) => v.toFixed(digits).replace(/^-(?=0\.?0*$)/, "").replace("-", "−");
/** The same price in cents per kWh. */
export const cents = (v: number) => euro(v / 10);
export const dayName = (day: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(parseDay(day));
export const monthName = (month: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long", year: "numeric" }).format(parseDay(`${month}-01`));

/** The same in the language of a page: a decimal comma, and the names of days and months. */
export function pricesIn(lang: PriceLang) {
  const { locale, again } = PRICE_TEXTS[lang];
  const number = (s: string) => (lang === "en" ? s : s.replace(".", ","));
  const date = (options: Intl.DateTimeFormatOptions, day: string) => new Intl.DateTimeFormat(locale, { timeZone: "UTC", ...options }).format(parseDay(day));
  return {
    euro: (v: number) => number(euro(v)),
    cents: (v: number) => number(cents(v)),
    dayName: (day: string) => date({ weekday: "long", day: "numeric", month: "long" }, day),
    monthName: (month: string) => date({ month: "long", year: "numeric" }, `${month}-01`),
    /** The label of an hour in dayPrices.ts, which can be "02:00 again". */
    hour: (label: string) => label.replace("again", again),
    /** At the start of a sentence. */
    sentence: (text: string) => text.charAt(0).toUpperCase() + text.slice(1),
  };
}
