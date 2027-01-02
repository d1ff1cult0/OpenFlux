/**
 * Connector: generation, load and flows from the grid operator or regulator that publishes them, for when
 * Energy-Charts, which passes on the same data, does not answer.
 *
 * - Belgium: Elia Open Data (opendata.elia.be). CC BY 4.0, stated on LICENCE_URL, which is read every day:
 *   without that statement the data is not used. Datasets ods201 (generation by fuel), ods001 (load) and ods026
 *   (physical flow by border), all updated once a day. Off until a person has read the licence (backlog item
 *   elia-licence-check) and sets OPENFLUX_ELIA=on.
 * - Germany and Austria: SMARD.de, with the check of its terms in smard.ts. A file per series and week, in MWh per
 *   quarter-hour. The numbers of the series are those in the addresses of the charts on the website.
 *
 * Compared with Energy-Charts for 14 to 20 December 2026, hour by hour: every fuel of Elia within 4 MW on average and
 * its load within 130 MW, the flows equal; wind, sun, coal, gas and load of SMARD equal. SMARD has fewer kinds: waste, oil and
 * coal gas are "Others" there, and its hydro is not split.
 */

import { cachedFetch, UpstreamError } from "../cache";
import { archiveTtl, DAY, type Range } from "../time";
import { licence as smardLicence, TERMS_URL, weeks } from "./smard";

export const LICENCE_URL = "https://opendata.elia.be/pages/licence/";
const ELIA = "https://opendata.elia.be/api/explore/v2.1/catalog/datasets";
const SMARD = "https://www.smard.de/app/chart_data";

type Values = Record<string, number | null>;

export interface Published {
  /** By the names that Energy-Charts has for the same series. */
  rows: Map<number, Values>;
  minutes: number;
  source: string;
  licence: string;
  attribution: string;
  endpoint: string;
  note: string;
  oldestFetch: number;
  latestFetch: number;
}

/** The series of Elia by the ids of Energy-Charts. */
const ELIA_FUELS: Record<string, string> = {
  Nuclear: "nuclear",
  "Hydro Run-of-river and poundage": "hydro_run_of_river",
  "Hydro Pumped Storage": "hydro_pumped_storage",
  Biomass: "biomass",
  "Fossil Oil": "fossil_oil",
  "Fossil Gas": "fossil_gas",
  "Energy Storage": "battery",
  Other: "others",
  Waste: "waste",
  "Wind Offshore": "wind_offshore",
  "Wind Onshore": "wind_onshore",
  Solar: "solar",
};
const ELIA_BORDERS: Record<string, string> = { France: "france", Germany: "germany", Luxembourg: "luxembourg", Netherlands: "netherlands", UnitedKingdom: "united_kingdom" };

/** Series of SMARD; several can belong to one kind. */
const SMARD_POWER: [number, string][] = [
  [1223, "fossil_brown_coal_lignite"],
  [4069, "fossil_hard_coal"],
  [4071, "fossil_gas"],
  [1226, "hydro_run_of_river"],
  [4070, "hydro_pumped_storage"],
  [4066, "biomass"],
  [1225, "wind_offshore"],
  [4067, "wind_onshore"],
  [4068, "solar"],
  [1227, "others"],
  [1228, "others"],
  [410, "load"],
];
/** What Austria does not have. */
const NOT_IN_AUSTRIA = [1223, 4069, 1225];

const NAMES: Record<string, string> = {
  nuclear: "Nuclear",
  hydro_run_of_river: "Hydro Run-of-River",
  hydro_pumped_storage: "Hydro pumped storage",
  biomass: "Biomass",
  fossil_brown_coal_lignite: "Fossil brown coal / lignite",
  fossil_hard_coal: "Fossil hard coal",
  fossil_oil: "Fossil oil",
  fossil_gas: "Fossil gas",
  battery: "Battery",
  others: "Others",
  waste: "Waste",
  wind_offshore: "Wind offshore",
  wind_onshore: "Wind onshore",
  solar: "Solar",
  load: "Load",
  residual_load: "Residual load",
  france: "France",
  germany: "Germany",
  luxembourg: "Luxembourg",
  netherlands: "Netherlands",
  united_kingdom: "United Kingdom",
  sum: "sum",
  renewable_share_of_load: "Renewable share of load",
  renewable_share_of_generation: "Renewable share of generation",
};
/** The name that Energy-Charts gives to a series. */
export const nameOf = (id: string) => NAMES[id] ?? id;

async function eliaLicence(): Promise<string> {
  const page = await cachedFetch("elia:licence", LICENCE_URL, DAY);
  if (Date.now() - page.fetchedAt > 7 * DAY) throw new Error("the licence of Elia Open Data could not be checked for a week");
  if (!/Creative Commons Attribution 4\.0 International Public License/.test(page.body)) throw new Error("the licence of Elia Open Data has changed and has to be read again before its data is used");
  return "CC BY 4.0 (creativecommons.org/licenses/by/4.0) from Elia, opendata.elia.be";
}

interface EliaRow {
  datetime: string;
  [column: string]: string | number | null;
}

/** The rows of a dataset in a range, asked for by week, so that the stored parts can be used again. */
async function elia(dataset: string, columns: string, range: Range): Promise<{ rows: EliaRow[]; fetched: number[] }> {
  const rows: EliaRow[] = [];
  const fetched: number[] = [];
  for (const week of weeks(range)) {
    if (week.start > Date.now()) break;
    const [from, to] = [week.start, week.end].map((t) => new Date(t).toISOString());
    const query = new URLSearchParams({ select: `datetime,${columns}`, where: `datetime >= '${from}' and datetime < '${to}'`, timezone: "UTC" });
    const res = await cachedFetch(`elia:${dataset}:week=${from.slice(0, 13)}`, `${ELIA}/${dataset}/exports/json?${query}`, archiveTtl(week));
    fetched.push(res.fetchedAt);
    rows.push(...(JSON.parse(res.body) as EliaRow[]));
  }
  return { rows, fetched };
}

const inside = (t: number, range: Range) => t >= range.start && t < range.end;
const ages = (fetched: number[]) => ({ oldestFetch: Math.min(...fetched, Date.now()), latestFetch: fetched.length ? Math.max(...fetched) : Date.now() });
const add = (rows: Map<number, Values>, t: number, id: string, v: number) => {
  const row = rows.get(t) ?? {};
  row[id] = (row[id] ?? 0) + v;
  rows.set(t, row);
};

/** Kinds of generation that count as renewable, and the part of them that does, as in the shares of Energy-Charts. */
const RENEWABLE: Record<string, number> = { hydro_run_of_river: 1, biomass: 1, wind_offshore: 1, wind_onshore: 1, solar: 1, waste: 0.5 };

/** The renewable shares in %, for a source that tells waste apart. */
function addShares(rows: Map<number, Values>) {
  for (const row of rows.values()) {
    const generation = Object.values(ELIA_FUELS).reduce((sum, id) => sum + (row[id] ?? 0), 0);
    const renewable = Object.entries(RENEWABLE).reduce((sum, [id, part]) => sum + part * (row[id] ?? 0), 0);
    row.renewable_share_of_load = row.load ? (100 * renewable) / row.load : null;
    row.renewable_share_of_generation = generation > 0 ? (100 * renewable) / generation : null;
  }
  return rows;
}

/**
 * Leaves out the times at which one of the series has no value yet, and adds the residual load. The series do not come
 * at the same moment (the sun of Germany can be a day later), and a sum without one of them would be wrong.
 */
function complete(rows: Map<number, Values>, given: Map<number, number>, series: number): Map<number, Values> {
  for (const [t, row] of rows) {
    if (given.get(t) !== series) rows.delete(t);
    else row.residual_load = row.load! - (row.wind_onshore ?? 0) - (row.wind_offshore ?? 0) - (row.solar ?? 0);
  }
  return new Map([...rows].sort(([a], [b]) => a - b));
}

const ELIA_NOTE = `Taken from Elia itself, as Energy-Charts did not answer. Elia updates it once a day. Terms: ${LICENCE_URL}`;
const ELIA_SOURCE = { minutes: 15, source: "Elia Open Data", attribution: "Elia, opendata.elia.be (CC BY 4.0)" };

const eliaOn = () => process.env.OPENFLUX_ELIA === "on";

/** Generation by type and load in MW, or null for a country without such a source here. */
export async function publishedPower(country: string, range: Range): Promise<Published | null> {
  const rows = new Map<number, Values>();
  /** How many series have a value at each time. */
  const given = new Map<number, number>();
  const put = (t: number, id: string, v: number) => {
    if (!inside(t, range)) return;
    add(rows, t, id, v);
    given.set(t, (given.get(t) ?? 0) + 1);
  };
  if (country === "be") {
    if (!eliaOn()) return null;
    const licence = await eliaLicence();
    const generation = await elia("ods201", "fueltypeentsoe,generatedpower", range);
    const load = await elia("ods001", "totalload", range);
    for (const r of generation.rows) {
      const id = ELIA_FUELS[String(r.fueltypeentsoe)];
      // Pumped storage has no value while it pumps: it generates nothing then.
      const v = r.generatedpower ?? (id === "hydro_pumped_storage" ? 0 : null);
      if (id && typeof v === "number") put(Date.parse(r.datetime), id, v);
    }
    for (const r of load.rows) if (typeof r.totalload === "number") put(Date.parse(r.datetime), "load", r.totalload);
    return {
      ...ELIA_SOURCE,
      rows: addShares(complete(rows, given, Object.keys(ELIA_FUELS).length + 1)),
      licence,
      endpoint: `${ELIA}/ods201`,
      note: ELIA_NOTE,
      ...ages([...generation.fetched, ...load.fetched]),
    };
  }
  if (country !== "de" && country !== "at") return null;
  const licence = await smardLicence();
  const region = country.toUpperCase();
  const fetched: number[] = [];
  const wanted = SMARD_POWER.filter(([number]) => country === "de" || !NOT_IN_AUSTRIA.includes(number));
  for (const [number, id] of wanted) {
    for (const week of weeks(range)) {
      if (week.start > Date.now()) break;
      const key = `smard:power:${region}:${number}:week=${new Date(week.start).toISOString().slice(0, 13)}`;
      const res = await cachedFetch(key, `${SMARD}/${number}/${region}/${number}_${region}_quarterhour_${week.start}.json`, archiveTtl(week)).catch((e) => {
        // The file of a week comes with its first value, and some series are more than a week behind the others.
        if (e instanceof UpstreamError && e.status === 404 && week.end > Date.now() - 14 * DAY) return null;
        throw e;
      });
      if (!res) continue;
      fetched.push(res.fetchedAt);
      // MWh in a quarter of an hour.
      for (const [t, v] of (JSON.parse(res.body) as { series: [number, number | null][] }).series) if (v !== null) put(t, id, 4 * v);
    }
  }
  return {
    rows: complete(rows, given, wanted.length),
    minutes: 15,
    source: "SMARD.de (Bundesnetzagentur)",
    licence,
    attribution: "Bundesnetzagentur | SMARD.de (CC BY 4.0)",
    endpoint: `${SMARD}/{series}/${region}/{series}_${region}_quarterhour_{week}.json`,
    note: `Taken from SMARD.de itself, as Energy-Charts did not answer. It counts waste, oil and coal gas as Others, and all hydro power except pumped storage as run-of-river. Terms: ${TERMS_URL}`,
    ...ages(fetched),
  };
}

/** Physical flows over the borders in GW, positive for imports, or null for a country without such a source here. */
export async function publishedFlows(country: string, range: Range): Promise<Published | null> {
  if (country !== "be" || !eliaOn()) return null;
  const licence = await eliaLicence();
  const { rows: given, fetched } = await elia("ods026", "controlarea,physicalflowatborder", range);
  const rows = new Map<number, Values>();
  for (const r of given) {
    const t = Date.parse(r.datetime);
    const id = ELIA_BORDERS[String(r.controlarea)];
    // Elia counts exports as positive.
    if (!id || !inside(t, range) || typeof r.physicalflowatborder !== "number") continue;
    add(rows, t, id, -r.physicalflowatborder / 1000);
    add(rows, t, "sum", -r.physicalflowatborder / 1000);
  }
  return {
    ...ELIA_SOURCE,
    rows: new Map([...rows].sort(([a], [b]) => a - b)),
    licence,
    endpoint: `${ELIA}/ods026`,
    note: ELIA_NOTE,
    ...ages(fetched),
  };
}
