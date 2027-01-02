/**
 * Reference catalogue: bidding zones, countries, production types and their
 * colour semantics. Shared by server and client (no Node imports).
 */

export interface Zone {
  /** Energy-Charts bidding-zone code (v2 API). */
  code: string;
  name: string;
  /** ISO 3166-1 numeric code of the country drawn for this zone on the map. */
  isoNumeric: string;
  /** Energy-Charts country code for generation / flow data, if any. */
  country?: string;
  /** ENTSO-E EIC area code (private-mode connector). */
  eic?: string;
  /** For countries split into several zones, the zone shown is a proxy. */
  mapNote?: string;
  /** First delivery day of the zone, where it is younger than the data. */
  since?: string;
  /** What there was before, for the message about it. */
  before?: string;
}

/** Until 30 September 2018 Germany, Austria and Luxembourg were one zone. */
const SPLIT_2018 = { since: "2018-10-01", before: "Germany, Austria and Luxembourg were one bidding zone until 30 September 2018, and its prices are not here" };

/**
 * Zones whose day-ahead prices Energy-Charts publishes as CC BY 4.0
 * (Bundesnetzagentur | SMARD.de), per the Energy-Charts API documentation.
 * The licence is nevertheless re-checked on every response.
 */
export const OPEN_PRICE_ZONES: Zone[] = [
  { code: "BE", name: "Belgium", isoNumeric: "056", country: "be", eic: "10YBE----------2" },
  { code: "NL", name: "Netherlands", isoNumeric: "528", country: "nl", eic: "10YNL----------L" },
  { code: "FR", name: "France", isoNumeric: "250", country: "fr", eic: "10YFR-RTE------C" },
  { code: "DE-LU", name: "Germany–Luxembourg", isoNumeric: "276", country: "de", eic: "10Y1001A1001A82H", ...SPLIT_2018 },
  { code: "AT", name: "Austria", isoNumeric: "040", country: "at", eic: "10YAT-APG------L", ...SPLIT_2018 },
  { code: "CH", name: "Switzerland", isoNumeric: "756", country: "ch", eic: "10YCH-SWISSGRIDZ" },
  { code: "CZ", name: "Czechia", isoNumeric: "203", country: "cz", eic: "10YCZ-CEPS-----N" },
  { code: "PL", name: "Poland", isoNumeric: "616", country: "pl", eic: "10YPL-AREA-----S" },
  { code: "DK1", name: "Denmark West (DK1)", isoNumeric: "208", country: "dk", eic: "10YDK-1--------W", mapNote: "Denmark is drawn with the DK1 price" },
  { code: "DK2", name: "Denmark East (DK2)", isoNumeric: "", country: "dk", eic: "10YDK-2--------M" },
  { code: "NO2", name: "Norway South-West (NO2)", isoNumeric: "578", country: "no", eic: "10YNO-2--------T", mapNote: "Norway is drawn with the NO2 price" },
  { code: "SE4", name: "Sweden South (SE4)", isoNumeric: "752", country: "se", eic: "10Y1001A1001A47J", mapNote: "Sweden is drawn with the SE4 price" },
  { code: "HU", name: "Hungary", isoNumeric: "348", country: "hu", eic: "10YHU-MAVIR----U" },
  { code: "SI", name: "Slovenia", isoNumeric: "705", country: "si", eic: "10YSI-ELES-----O" },
  { code: "IT-North", name: "Italy North", isoNumeric: "380", country: "it", eic: "10Y1001A1001A73I", mapNote: "Italy is drawn with the IT-North price" },
];

export const LUXEMBOURG_ISO = "442"; // drawn with DE-LU

export function zoneByCode(code: string): Zone | undefined {
  return OPEN_PRICE_ZONES.find((z) => z.code === code);
}

/** Why there are no prices of a zone on a day before it existed; null when it did. */
export function beforeZone(code: string, day: string): string | null {
  const zone = zoneByCode(code);
  if (!zone?.since || day >= zone.since) return null;
  return `no prices of ${zone.code} before ${zone.since}: ${zone.before}`;
}

/** The page with the prices of a zone, today and tomorrow. */
export const pricePath = (z: Zone) => `/explore/prices/${z.code.toLowerCase()}`;

/** The zone of the last part of that address. */
export const zoneOfPath = (name: string) => OPEN_PRICE_ZONES.find((z) => z.code.toLowerCase() === name);

/** Countries with generation-mix data in the Overview selector. */
export const MIX_COUNTRIES: { code: string; name: string }[] = [
  { code: "be", name: "Belgium" },
  { code: "nl", name: "Netherlands" },
  { code: "fr", name: "France" },
  { code: "de", name: "Germany" },
  { code: "at", name: "Austria" },
  { code: "ch", name: "Switzerland" },
  { code: "pl", name: "Poland" },
];

export interface ProductionType {
  key: string;
  label: string;
  color: string;
  renewable: boolean;
  /**
   * Life-cycle emission factor, gCO2eq/kWh: IPCC AR5 WG III (2014), Annex III,
   * Table A.III.2, median values. `null` where AR5 gives no median for the
   * category; such generation is excluded from intensity estimates and the
   * coverage is reported.
   */
  gco2PerKwh: number | null;
}

/**
 * Production types as named by Energy-Charts `public_power`, ordered for
 * stacking (baseload at the bottom). Colours follow common energy-chart
 * conventions: nuclear purple, fossil browns/greys, gas orange, renewables
 * greens and blues, solar yellow.
 */
export const PRODUCTION_TYPES: ProductionType[] = [
  { key: "Nuclear", label: "Nuclear", color: "#7a5195", renewable: false, gco2PerKwh: 12 },
  { key: "Fossil brown coal / lignite", label: "Lignite", color: "#6b4f3a", renewable: false, gco2PerKwh: 820 },
  { key: "Fossil hard coal", label: "Hard coal", color: "#45403a", renewable: false, gco2PerKwh: 820 },
  { key: "Fossil coal-derived gas", label: "Coal-derived gas", color: "#5e5a55", renewable: false, gco2PerKwh: null },
  { key: "Fossil oil", label: "Oil", color: "#8c3b3b", renewable: false, gco2PerKwh: null },
  { key: "Fossil gas", label: "Gas", color: "#d9853b", renewable: false, gco2PerKwh: 490 },
  { key: "Waste", label: "Waste", color: "#8a8a7a", renewable: false, gco2PerKwh: null },
  { key: "Others", label: "Other", color: "#b3b3ab", renewable: false, gco2PerKwh: null },
  { key: "Biomass", label: "Biomass", color: "#5f8a3a", renewable: true, gco2PerKwh: 230 },
  { key: "Geothermal", label: "Geothermal", color: "#a0522d", renewable: true, gco2PerKwh: 38 },
  { key: "Hydro Run-of-River", label: "Hydro run-of-river", color: "#2f6f9f", renewable: true, gco2PerKwh: 24 },
  { key: "Hydro water reservoir", label: "Hydro reservoir", color: "#255a85", renewable: true, gco2PerKwh: 24 },
  { key: "Hydro pumped storage", label: "Pumped storage", color: "#5a8fb8", renewable: false, gco2PerKwh: null },
  { key: "Battery", label: "Battery", color: "#4e9c9c", renewable: false, gco2PerKwh: null },
  { key: "Wind offshore", label: "Wind offshore", color: "#1f5f8b", renewable: true, gco2PerKwh: 12 },
  { key: "Wind onshore", label: "Wind onshore", color: "#5aa0d0", renewable: true, gco2PerKwh: 11 },
  { key: "Solar", label: "Solar", color: "#e8b62c", renewable: true, gco2PerKwh: 48 },
];

export function productionType(key: string): ProductionType | undefined {
  return PRODUCTION_TYPES.find((p) => p.key === key);
}

/** Non-generation series in `public_power` handled separately. */
export const PUBLIC_POWER_SPECIAL = new Set([
  "Load",
  "Residual load",
  "Renewable share of load",
  "Renewable share of generation",
  "Cross border electricity trading",
  "Hydro pumped storage consumption",
  "Battery consumption",
]);
