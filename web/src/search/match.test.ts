import { describe, expect, it } from "vitest";
import { entries } from "./entries";
import { guess, near, prepare, search, terms } from "./match";

const index = prepare(await entries());
const first = (query: string, n = 1) => search(index, query).slice(0, n).map((h) => h.entry.href);

describe("the search of the site", () => {
  it("finds what people look for, by its other names too", () => {
    const wanted: [string, string][] = [
      ["load flow calculator", "/engineer/newton-raphson"],
      ["load flow", "/engineer/grid"],
      ["power flow online", "/engineer/grid"],
      ["pv curve", "/engineer/lab"],
      ["ybus", "/engineer/y-bus"],
      ["admittance matrix", "/learn/power-flow-fundamentals/network-model"],
      ["fault current", "/engineer/short-circuit"],
      ["swing equation", "/engineer/transient-stability"],
      ["equal area criterion", "/engineer/transient-stability"],
      ["psse raw to matpower", "/engineer/convert"],
      ["contingency analysis python", "/learn/guides/n-1-python"],
      ["ieee 118", "/engineer/networks/pglib_case118_ieee"],
      ["ieee 14 bus", "/engineer/networks/pglib_case14_ieee"],
      ["per unit", "/engineer/per-unit"],
      ["gauss seidel", "/learn/guides/gauss-seidel-python"],
      ["electricity price tomorrow", "/explore/prices"],
      ["home assistant", "/learn/guides/home-assistant-electricity-prices"],
      ["exercises", "/learn/power-flow-fundamentals/exercises"],
      ["practice", "/learn/practice"],
      ["api", "/engineer/api"],
    ];
    const missed = wanted.filter(([query, href]) => !first(query, 4).includes(href)).map(([query]) => [query, first(query, 4)]);
    expect(missed).toEqual([]);
  });

  it("puts first what somebody most likely wants", () => {
    expect(first("load flow", 2)).toEqual(["/engineer/grid", "/engineer/newton-raphson"]);
    expect(first("power flow")).toEqual(["/engineer/grid"]);
    expect(first("n-1")).toEqual(["/engineer/lab"]);
    expect(first("short circuit")).toEqual(["/engineer/short-circuit"]);
    expect(first("pss/e")).toEqual(["/engineer/convert"]);
    for (const query of ["electricity prices", "day-ahead prices", "spot price"]) expect(first(query)).toEqual(["/explore/prices"]);
    expect(first("electricity price belgium")).toEqual(["/explore/prices/be"]);
    expect(first("ieee 14-bus", 2).sort()).toEqual(["/engineer/networks/pglib_case14_ieee", "/learn/guides/ieee-14-bus"]);
    expect(first("calculators")).toEqual(["/engineer/calculators"]);
  });

  it("finds a half-typed word, and needs all words", () => {
    expect(first("econ")).toEqual(["/engineer/economic-dispatch"]);
    expect(first("load fl", 12).length).toBeGreaterThan(3);
    expect(first("dispatch zebra")).toEqual([]);
    expect(first("  ")).toEqual([]);
    expect(terms("How to calculate the load flow")).toEqual(["powerflow"]);
  });

  it("knows the words of somebody who comes for the first time", () => {
    const wanted: [string, string][] = [
      ["install", "/engineer/install"],
      ["pip install", "/engineer/install"],
      ["import matpower", "/engineer/convert"],
      ["open my file", "/engineer/grid"],
      ["export svg", "/engineer/grid"],
      ["homework", "/engineer/newton-raphson"],
      ["check my answer", "/engineer/newton-raphson"],
      ["3-bus problem", "/engineer/newton-raphson"],
      ["solar park", "/engineer/lab"],
      ["hosting capacity", "/learn/guides/hosting-capacity"],
      ["voltage rise", "/learn/guides/hosting-capacity"],
      ["teacher", "/teach"],
    ];
    const missed = wanted.filter(([query, href]) => !first(query, 4).includes(href)).map(([query]) => [query, first(query, 4)]);
    expect(missed).toEqual([]);
  });

  it("knows the words of the workshop and of other languages", () => {
    const wanted: [string, string][] = [
      ...["kw to amps", "kva to ampere", "star delta", "wye delta", "motor current", "3 phase power", "power triangle", "driefasig vermogen", "drehstrom"].map((q): [string, string] => [q, "/engineer/three-phase-power"]),
      ...["cable size", "cable sizing", "wire size", "awg", "spanningsval", "spannungsfall", "chute de tension"].map((q): [string, string] => [q, "/engineer/voltage-drop"]),
      ...["capacitor bank", "cos phi", "facteur de puissance"].map((q): [string, string] => [q, "/engineer/power-factor"]),
      ...["droop", "inertia", "nadir", "rocof", "load frequency control", "statiek"].map((q): [string, string] => [q, "/engineer/frequency-control"]),
      ...["slip", "asynchronous motor", "torque speed", "star-delta starter", "inductiemotor", "schlupf"].map((q): [string, string] => [q, "/engineer/induction-motor"]),
      ...["idmt", "time dial", "tms", "selectivity", "relay"].map((q): [string, string] => [q, "/engineer/relay-coordination"]),
      ...["fault level", "breaker", "breaking capacity", "iec 60909", "peak current", "kortsluiting", "kurzschluss", "court-circuit"].map((q): [string, string] => [q, "/engineer/transformer-short-circuit"]),
      ...["stroomprijs", "elektriciteitsprijs", "strompreis", "prix electricite", "negative prices"].map((q): [string, string] => [q, "/explore/prices"]),
      ["opf", "/engineer/locational-prices"],
      ["optimal power flow", "/engineer/locational-prices"],
      ["lastfluss", "/engineer/grid"],
      ["inertia", "/engineer/transient-stability"],
      ["gmr", "/engineer/line-parameters"],
      ["surge impedance", "/engineer/transmission-line"],
      ["co2", "/explore/overview"],
      ["mcp", "/engineer/install"],
      ["iframe", "/teach"],
      ["csv", "/engineer/api"],
    ];
    const missed = wanted.filter(([query, href]) => !first(query, 4).includes(href)).map(([query]) => [query, first(query, 4)]);
    expect(missed).toEqual([]);
  });

  it("offers pages with some of the words when no page has all", () => {
    expect(first("2 MW windmill on my feeder")).toEqual([]);
    expect(near(index, "2 MW windmill on my feeder")[0].entry.href).toBe("/engineer/lab");
    expect(near(index, "dispatch zebra")[0].entry.href).toBe("/engineer/economic-dispatch");
    expect(near(index, "zebra")).toEqual([]);
  });

  it("guesses the page from an address that does not exist", () => {
    const best = (path: string) => guess(index, path)[0]?.href;
    expect(best("/engineer/simulation")).toBe("/engineer/lab");
    expect(best("/learn/guides/n-1")).toBe("/engineer/lab");
    expect(best("/engineer/short_circuit.html")).toBe("/engineer/short-circuit");
    expect(best("/tools/voltage-drop-calculator/")).toBe("/engineer/voltage-drop");
    expect(best("/engineer/induction-motor/xyzzy")).toBe("/engineer/induction-motor");
    expect(guess(index, "/%E0%A4%A/xyzzy")).toEqual([]);
  });

  it("points to the heading", () => {
    const hit = search(index, "point by point iec 60909 standard").concat(search(index, "by the standard iec 60909"))[0];
    expect(hit.entry.href).toBe("/learn/guides/short-circuit-python");
    expect(hit.section?.[1]).toBeTruthy();
  });

  it("has every page once", () => {
    const hrefs = index.map((x) => x.entry.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});
