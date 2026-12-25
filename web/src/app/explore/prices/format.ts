import { parseDay } from "@/platform/time";

/** A price in €/MWh with two decimals, and a real minus sign. */
export const euro = (v: number, digits = 2) => v.toFixed(digits).replace(/^-(?=0\.?0*$)/, "").replace("-", "−");
/** The same price in cents per kWh. */
export const cents = (v: number) => euro(v / 10);
export const dayName = (day: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(parseDay(day));
export const monthName = (month: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long", year: "numeric" }).format(parseDay(`${month}-01`));
