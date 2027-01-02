/**
 * Practice problems with other numbers in every set. A set number gives the same
 * problems to everybody, so a class can share one. The answers are calculated from
 * the numbers as printed; practice.test.ts compares them with the calculators of the
 * website, which do not use these formulas.
 */
import { randomFrom } from "../engine/assignment";
import { EPSILON } from "../engine/lineGeometry";

export interface Ask {
  label: string;
  unit: string;
  value: number;
  /** Decimals in the solution. */
  digits: number;
  /** Largest relative error that still counts as right; 1 % if absent. */
  tolerance?: number;
  /** Answers that follow from a common mistake. */
  traps?: { value: number; hint: string }[];
}

export interface Problem {
  id: string;
  title: string;
  /** Chapter that explains it, of the course or of the guides, or the address of another page. */
  chapter: string;
  /** Paragraphs; formulas between $, or a whole paragraph between $$. */
  text: string[];
  ask: Ask[];
  solution: string[];
}

const GUIDES = ["short-circuit-python"];
/** Where a problem is explained: the address, and what kind of page that is. */
export function lessonOf(chapter: string): { href: string; kind: "page" | "guide" | "chapter" } {
  if (chapter.startsWith("/")) return { href: chapter, kind: "page" };
  return GUIDES.includes(chapter) ? { href: `/learn/guides/${chapter}`, kind: "guide" } : { href: `/learn/power-flow-fundamentals/${chapter}`, kind: "chapter" };
}

export const LAST_SET = 9999;
const tex = String.raw;
const DEG = 180 / Math.PI;

type Draw = ReturnType<typeof drawer>;

function drawer(seed: string) {
  const random = randomFrom(seed);
  return {
    /** A multiple of `step` from `low` to `high`, without the noise of binary fractions. */
    from: (low: number, high: number, step: number) => Number((low + step * Math.floor(random() * (Math.round((high - low) / step) + 1))).toFixed(4)),
    of: <T>(items: readonly T[]) => items[Math.floor(random() * items.length)],
  };
}

const f = (value: number, digits: number) => (Number(value.toFixed(digits)) === 0 ? 0 : value).toFixed(digits);
/** With its sign, for in a sum. */
const plus = (value: number, digits: number) => `${value < 0 ? "-" : "+"} ${f(Math.abs(value), digits)}`;

function lineInPerUnit({ from, of }: Draw): Omit<Problem, "id"> {
  const v = of([70, 110, 150, 220, 380]);
  const s = 100;
  const km = from(20, 90, 5);
  const r = from(0.03, 0.12, 0.01);
  const x = from(0.28, 0.42, 0.01);
  const z = (v * v) / s;
  // Small values need more decimals to stay within the tolerance.
  const digits = (r * km) / z < 0.01 ? 6 : 5;
  return {
    title: "A line in per unit",
    chapter: "per-unit",
    text: [tex`A ${v} kV line is ${km} km long and has $R' = ${r}\ \Omega$/km and $X' = ${x}\ \Omega$/km. The base power is ${s} MVA and the base voltage ${v} kV. What are the base impedance and the series impedance of the line in per unit?`],
    ask: [
      { label: "Base impedance", unit: "Ω", value: z, digits: 1, traps: [{ value: z / Math.sqrt(3), hint: "With the line voltage and the three-phase power there is no √3 in the base impedance." }] },
      { label: "Resistance r", unit: "pu", value: (r * km) / z, digits },
      { label: "Reactance x", unit: "pu", value: (x * km) / z, digits: 5, traps: [{ value: x * km, hint: "This is the reactance in ohm: divide it by the base impedance." }] },
    ],
    solution: [
      tex`$$Z_\text{base} = \frac{V_\text{base}^2}{S_\text{base}} = \frac{${v}^2}{${s}} = ${f(z, 1)}\ \Omega$$`,
      tex`$$r = \frac{${r} \cdot ${km}}{${f(z, 1)}} = ${f((r * km) / z, digits)}\ \text{pu}$$ $$x = \frac{${x} \cdot ${km}}{${f(z, 1)}} = ${f((x * km) / z, 5)}\ \text{pu}$$`,
    ],
  };
}

function transformer({ from, of }: Draw): Omit<Problem, "id"> {
  const sn = of([25, 40, 50, 63, 80, 125]);
  const uk = from(8, 16, 0.5);
  const [v1, v2] = of([[150, 36], [110, 20], [220, 110], [150, 70]] as const);
  const s = 100;
  const own = uk / 100;
  const x = (own * s) / sn;
  const ohm = (own * v1 * v1) / sn;
  return {
    title: "A transformer on another base",
    chapter: "per-unit",
    text: [tex`A transformer of ${sn} MVA, ${v1}/${v2} kV, has a short-circuit voltage of ${uk} %. Neglect its resistance. The network uses a base power of ${s} MVA and the rated voltages of the transformer as base voltages.`],
    ask: [
      { label: "Reactance on the base of the network", unit: "pu", value: x, digits: 4, traps: [{ value: (own * sn) / s, hint: "The ratio of the powers is upside down: on a larger base power the same ohms are a larger per-unit value." }, { value: own, hint: "This is the value on the transformer's own rating. Move it to 100 MVA." }] },
      { label: `Reactance seen from the ${v1} kV side`, unit: "Ω", value: ohm, digits: 2, traps: [{ value: (own * v2 * v2) / sn, hint: `This is the value seen from the ${v2} kV side.` }] },
    ],
    solution: [
      tex`The short-circuit voltage is the reactance in per unit on the transformer's own rating: $x = ${f(own, 3)}$ pu. The base voltages are the same, so only the power changes:`,
      tex`$$x_\text{new} = ${f(own, 3)} \cdot \frac{${s}}{${sn}} = ${f(x, 4)}\ \text{pu}$$`,
      tex`In ohm, either base gives the same: $$X = ${f(own, 3)} \cdot \frac{${v1}^2}{${sn}} = ${f(ohm, 2)}\ \Omega$$`,
    ],
  };
}

function transformerTest({ from, of }: Draw): Omit<Problem, "id"> {
  const [high, low] = of([[2400, 240], [2000, 200], [1000, 200], [400, 200]] as const);
  const kva = of([5, 10, 20, 25]);
  const amps = Number(((1000 * kva) / high).toFixed(2));
  const shortV = Math.round(high * from(0.03, 0.05, 0.002));
  const shortP = Math.round(1000 * kva * from(0.012, 0.02, 0.001));
  const openP = 5 * Math.round((1000 * kva * from(0.004, 0.008, 0.001)) / 5);
  const pf = of([0.8, 0.85, 0.9]);
  const z = shortV / amps;
  const r = shortP / amps ** 2;
  const x = Math.sqrt(z ** 2 - r ** 2);
  const output = 1000 * kva * pf;
  const efficiency = (100 * output) / (output + shortP + openP);
  const digits = z < 10 ? 4 : 3;
  const a = high / low;
  return {
    title: "A transformer from its tests",
    chapter: "/engineer/transformer-tests",
    text: [
      tex`A single-phase transformer of ${kva} kVA, ${high}/${low} V, is tested. Open circuit, at the ${low} V side at the rated voltage: ${openP} W. Short circuit, at the ${high} V side at the rated current: ${shortV} V, ${amps} A, ${shortP} W.`,
      tex`What are the series resistance and reactance seen from the ${high} V side, and the efficiency at the rated current and voltage with a power factor of ${pf}?`,
    ],
    ask: [
      { label: "Resistance", unit: "Ω", value: r, digits, traps: [{ value: r / a ** 2, hint: `This is the value seen from the ${low} V side. The test was done at the ${high} V side.` }] },
      { label: "Reactance", unit: "Ω", value: x, digits, traps: [{ value: z, hint: "This is the impedance. Take the resistance out of it, with squares." }, { value: x / a ** 2, hint: `This is the value seen from the ${low} V side. The test was done at the ${high} V side.` }] },
      {
        label: "Efficiency",
        unit: "%",
        value: efficiency,
        digits: 2,
        tolerance: 0.0005,
        traps: [
          { value: (100 * output) / (output + shortP), hint: "The iron losses are missing: they are there at every load." },
          { value: (100 * output) / (output + openP), hint: "The copper losses are missing: the short-circuit test gives them." },
          { value: (100000 * kva) / (1000 * kva + shortP + openP), hint: `The load takes ${pf} times ${kva} kVA, not all of it.` },
        ],
      },
    ],
    solution: [
      tex`In the short-circuit test nearly all power goes to the resistance, and the voltage is that over the impedance:`,
      tex`$$R = \frac{P}{I^2} = \frac{${shortP}}{${amps}^2} = ${f(r, digits)}\ \Omega, \qquad Z = \frac{V}{I} = \frac{${shortV}}{${amps}} = ${f(z, digits)}\ \Omega$$`,
      tex`$$X = \sqrt{Z^2 - R^2} = ${f(x, digits)}\ \Omega$$`,
      tex`At the rated current the copper losses are those of the short-circuit test, and at the rated voltage the iron losses are those of the open-circuit test:`,
      tex`$$\eta = \frac{${kva * 1000} \cdot ${pf}}{${kva * 1000} \cdot ${pf} + ${shortP} + ${openP}} = ${f(efficiency, 2)}\ \%$$`,
    ],
  };
}

function current({ from, of }: Draw): Omit<Problem, "id"> {
  const v = of([10, 15, 20, 36]);
  const p = from(2, 9, 0.5);
  const pf = from(0.8, 0.96, 0.02);
  const r = from(0.2, 1.2, 0.1);
  const i = (p * 1000) / (Math.sqrt(3) * v * pf);
  const q = p * Math.tan(Math.acos(pf));
  const loss = (3 * i * i * r) / 1000;
  const lossDigits = loss < 10 ? 3 : loss < 100 ? 2 : 1;
  return {
    title: "Current, reactive power and losses",
    chapter: "three-phase",
    text: [tex`A balanced three-phase load takes ${p} MW at ${v} kV (line voltage) with a power factor of ${pf} lagging. The cable to it has a resistance of ${r} $\Omega$ per phase.`],
    ask: [
      { label: "Line current", unit: "A", value: i, digits: 1, traps: [{ value: i * Math.sqrt(3), hint: "The power of three phases is √3 V I cos φ with the line voltage; the √3 is missing." }, { value: i * pf, hint: "Divide by the power factor as well: the current carries the apparent power." }] },
      { label: "Reactive power of the load", unit: "Mvar", value: q, digits: 3 },
      { label: "Losses in the cable", unit: "kW", value: loss, digits: lossDigits, traps: [{ value: loss / 3, hint: "This is the loss in one phase; there are three." }] },
    ],
    solution: [
      tex`$$I = \frac{P}{\sqrt{3}\,V \cos\varphi} = \frac{${p} \cdot 10^6}{\sqrt{3} \cdot ${v} \cdot 10^3 \cdot ${pf}} = ${f(i, 1)}\ \text{A}$$`,
      tex`$$Q = P \tan\varphi = ${p} \cdot \tan(\arccos ${pf}) = ${f(q, 3)}\ \text{Mvar}$$`,
      tex`$$P_\text{loss} = 3 R I^2 = 3 \cdot ${r} \cdot ${f(i, 1)}^2 = ${f(loss, lossDigits)}\ \text{kW}$$`,
    ],
  };
}

function compensation({ from }: Draw): Omit<Problem, "id"> {
  const p = from(5, 40, 1);
  const before = from(0.7, 0.85, 0.01);
  const after = from(0.93, 0.98, 0.01);
  const [t1, t2] = [before, after].map((c) => Math.tan(Math.acos(c)));
  const q = p * (t1 - t2);
  const less = 100 * (1 - (before / after) ** 2);
  return {
    title: "Compensation of reactive power",
    chapter: "three-phase",
    text: [tex`A factory takes ${p} MW with a power factor of ${before} lagging. A capacitor bank at its connection raises the power factor to ${after} lagging. The voltage does not change.`],
    ask: [
      { label: "Reactive power of the capacitors", unit: "Mvar", value: q, digits: 2, traps: [{ value: p / before - p / after, hint: "This is the difference in apparent power. Capacitors change Q, and P stays the same." }, { value: p * t1, hint: "This removes all reactive power. The power factor only has to rise to the value given." }] },
      { label: "Decrease of the losses in the line to the factory", unit: "%", value: less, digits: 1, traps: [{ value: 100 * (1 - before / after), hint: "This is the decrease of the current; the losses go with its square." }] },
    ],
    solution: [
      tex`$$Q_c = P(\tan\varphi_1 - \tan\varphi_2) = ${p} \cdot (${f(t1, 4)} - ${f(t2, 4)}) = ${f(q, 2)}\ \text{Mvar}$$`,
      tex`For the same power and voltage, the current is proportional to $1/\cos\varphi$, and the losses to its square:`,
      tex`$$1 - \left(\frac{${before}}{${after}}\right)^2 = ${f(less, 1)}\ \%$$`,
    ],
  };
}

function cable({ from, of }: Draw): Omit<Problem, "id"> {
  // Cross-section and the resistance of copper at 20 °C.
  const [area, r] = of([[10, 1.83], [16, 1.15], [25, 0.727], [35, 0.524], [50, 0.387], [70, 0.268]] as const);
  const x = 0.08;
  const amps = Math.round((area ** 0.62 * from(7, 11, 0.5)) / 5) * 5;
  const metres = from(60, 180, 5);
  const pf = from(0.8, 0.95, 0.01);
  const sin = Math.sqrt(1 - pf * pf);
  const ohm = r * pf + x * sin;
  const volts = (Math.sqrt(3) * amps * metres * ohm) / 1000;
  const percent = volts / 4;
  const longest = (3 * metres) / percent;
  return {
    title: "Voltage drop in a cable",
    chapter: "/engineer/voltage-drop",
    text: [
      tex`A three-phase cable of ${area} mm² copper brings ${amps} A over ${metres} m to a load with a power factor of ${pf} lagging. The voltage at its start is 400 V between the lines. The cable has $R' = ${r}\ \Omega$/km and $X' = ${x}\ \Omega$/km.`,
      "How much is the voltage drop between the lines, by the usual formula, and how long may this cable be if the drop has to stay within 3 %?",
    ],
    ask: [
      { label: "Voltage drop", unit: "V", value: volts, digits: 2, traps: [{ value: volts / Math.sqrt(3), hint: "This is the drop per phase. Between the lines it is √3 times as much." }, { value: (2 * volts) / Math.sqrt(3), hint: "The factor 2 is for one phase, where the current comes back through the same cable. For three phases it is √3." }] },
      { label: "As a share of 400 V", unit: "%", value: percent, digits: 2, traps: [{ value: percent * Math.sqrt(3), hint: "Divide by the voltage between the lines, as the drop is between the lines too." }] },
      { label: "Greatest length", unit: "m", value: longest, digits: 0 },
    ],
    solution: [
      tex`With $\sin\varphi = \sqrt{1 - ${pf}^2} = ${f(sin, 4)}$ and the length in km:`,
      tex`$$\Delta V = \sqrt{3}\, I\, \ell\, (R'\cos\varphi + X'\sin\varphi) = \sqrt{3} \cdot ${amps} \cdot ${metres / 1000} \cdot (${r} \cdot ${pf} + ${x} \cdot ${f(sin, 4)}) = ${f(volts, 2)}\ \text{V}$$`,
      tex`$$\frac{${f(volts, 2)}}{400} = ${f(percent, 2)}\ \%$$`,
      tex`The drop is proportional to the length, so 3 % is reached at $${metres} \cdot 3 / ${f(percent, 2)} = ${f(longest, 0)}$ m.`,
    ],
  };
}

function relays({ from, of }: Draw): Omit<Problem, "id"> {
  const pick1 = from(100, 300, 20);
  const pick2 = pick1 + from(60, 300, 20);
  const fault = pick2 * from(5, 12, 1);
  const tms1 = of([0.05, 0.1, 0.15, 0.2]);
  const margin = of([0.3, 0.35, 0.4]);
  const unit = (pick: number) => 0.14 / ((fault / pick) ** 0.02 - 1);
  const [u1, u2] = [unit(pick1), unit(pick2)];
  const t1 = tms1 * u1;
  const tms2 = (t1 + margin) / u2;
  return {
    title: "Overcurrent relays in series",
    chapter: "/engineer/relay-coordination",
    text: [
      tex`Two standard inverse relays protect a feeder. Relay A, nearest the fault, picks up at ${pick1} A and has a time multiplier of ${tms1}. Relay B, nearer the source, picks up at ${pick2} A. The largest fault current behind both is ${fault} A.`,
      `When does relay A trip, and which time multiplier lets relay B trip ${margin} s later?`,
    ],
    ask: [
      { label: "Trip time of relay A", unit: "s", value: t1, digits: 3, traps: [{ value: u1, hint: "This is the time with a multiplier of 1. Multiply it by the one of relay A." }, { value: (tms1 * 13.5) / (fault / pick1 - 1), hint: "This is the very inverse curve. For standard inverse the constants are 0.14 and 0.02." }] },
      { label: "Time multiplier of relay B", unit: "", value: tms2, digits: 3, traps: [{ value: t1 / u2, hint: "Relay B would then trip together with relay A. Add the margin first." }, { value: (t1 + margin) / u1, hint: "Relay B has its own pick-up current, so another multiple of it." }] },
    ],
    solution: [
      tex`Relay A sees $${fault} / ${pick1} = ${f(fault / pick1, 3)}$ times its pick-up current:`,
      tex`$$t_A = ${tms1} \cdot \frac{0.14}{${f(fault / pick1, 3)}^{0.02} - 1} = ${tms1} \cdot ${f(u1, 3)} = ${f(t1, 3)}\ \text{s}$$`,
      tex`Relay B sees $${fault} / ${pick2} = ${f(fault / pick2, 3)}$ times its own. With a multiplier of 1 it would take:`,
      tex`$$\frac{0.14}{${f(fault / pick2, 3)}^{0.02} - 1} = ${f(u2, 3)}\ \text{s}$$`,
      tex`It has to trip at $${f(t1, 3)} + ${margin} = ${f(t1 + margin, 3)}$ s, so:`,
      tex`$$\mathrm{TMS}_B = \frac{${f(t1 + margin, 3)}}{${f(u2, 3)}} = ${f(tms2, 3)}$$`,
      "On the relay, round it up to the next step.",
    ],
  };
}

function components(draw: Draw): Omit<Problem, "id"> {
  const { from, of } = draw;
  const [ia, ib, ic] = [from(80, 140, 5), from(40, 110, 5), from(60, 130, 5)];
  const [b, c] = [of([-105, -110, -115, -125, -130, -135]), of([100, 105, 110, 125, 130, 140])];
  const rect = (m: number, deg: number) => [m * Math.cos(deg / DEG), m * Math.sin(deg / DEG)];
  /** A third of the sum, with b and c turned. */
  const third = (turnB: number, turnC: number) => {
    const parts = [rect(ia, 0), rect(ib, b + turnB), rect(ic, c + turnC)];
    const [re, im] = [0, 1].map((k) => (parts[0][k] + parts[1][k] + parts[2][k]) / 3);
    return { re, im, size: Math.hypot(re, im) };
  };
  const [zero, pos, neg] = [third(0, 0), third(120, 240), third(240, 120)];
  // Too small to find from rounded steps: draw other currents.
  if (Math.min(zero.size, neg.size) < 5) return components(draw);
  const line = (name: string, turnB: number, turnC: number, r: typeof zero) =>
    tex`$$${name} = \tfrac13\left(${ia} + ${ib}\angle{${b + turnB}}^\circ + ${ic}\angle{${c + turnC}}^\circ\right) = ${f(r.re, 2)} ${plus(r.im, 2).replace(/ /, " j")}, \qquad |${name}| = ${f(r.size, 2)}\ \text{A}$$`;
  return {
    title: "Symmetrical components",
    chapter: "/engineer/symmetrical-components",
    text: [
      tex`The currents in the three phases are $I_a = ${ia}$ A at $0^\circ$, $I_b = ${ib}$ A at $${b}^\circ$ and $I_c = ${ic}$ A at $${c}^\circ$.`,
      "How large are the zero, positive and negative sequence, and the current in the neutral?",
    ],
    ask: [
      { label: "Zero sequence", unit: "A", value: zero.size, digits: 2, tolerance: 0.02, traps: [{ value: 3 * zero.size, hint: "This is the sum of the three. The zero sequence is a third of it." }] },
      { label: "Positive sequence", unit: "A", value: pos.size, digits: 2, traps: [{ value: 3 * pos.size, hint: "The third is missing." }, { value: neg.size, hint: "This is the negative sequence. For the positive one, turn b by 120° and c by 240°." }] },
      { label: "Negative sequence", unit: "A", value: neg.size, digits: 2, tolerance: 0.02, traps: [{ value: 3 * neg.size, hint: "The third is missing." }, { value: pos.size, hint: "This is the positive sequence. For the negative one, turn b by 240° and c by 120°." }] },
      { label: "Current in the neutral", unit: "A", value: 3 * zero.size, digits: 2, tolerance: 0.02, traps: [{ value: zero.size, hint: "Every phase has this current, so the neutral carries three times as much." }] },
    ],
    solution: [
      tex`Turning by $a = 1\angle 120^\circ$ adds 120° to an angle, and by $a^2$ 240°:`,
      line("I_0", 0, 0, zero),
      line("I_1", 120, 240, pos),
      line("I_2", 240, 120, neg),
      tex`The neutral carries the sum of the three phases, which is $3 I_0$: ${f(3 * zero.size, 2)} A.`,
    ],
  };
}

function generator({ from, of }: Draw): Omit<Problem, "id"> {
  const [mva, kv, pf, x] = [of([50, 100, 200, 300, 500]), of([11, 13.8, 15, 20]), of([0.8, 0.85, 0.9]), from(1.2, 2, 0.1)];
  const [p, q] = [pf, Math.sqrt(1 - pf * pf)];
  const [re, im] = [1 + x * q, x * p];
  const e = Math.hypot(re, im);
  const delta = Math.atan2(im, re) * DEG;
  return {
    title: "Excitation of a synchronous generator",
    chapter: "/engineer/synchronous-generator",
    text: [
      tex`A generator with a round rotor is rated ${mva} MVA, ${kv} kV and power factor ${pf} lagging. Its synchronous reactance is ${x} pu and its resistance is negligible. It works at its rating.`,
      "How large is the internal voltage (EMF), how far does it lead the terminal voltage, and what is the most active power the machine could give with this excitation?",
    ],
    ask: [
      { label: "EMF", unit: "pu", value: e, digits: 3, traps: [{ value: 1 + x, hint: "The voltage across the reactance is not in phase with the terminal voltage: add them as phasors." }, { value: Math.hypot(1 - x * q, im), hint: "This is for a leading power factor. With a lagging one the EMF is higher." }, { value: e * kv, hint: "This is in kV. The question is in per unit." }] },
      { label: "Load angle", unit: "degrees", value: delta, digits: 2, traps: [{ value: Math.acos(pf) * DEG, hint: "This is the angle between the voltage and the current. The load angle is that between the EMF and the voltage." }] },
      { label: "Most active power", unit: "MW", value: (mva * e) / x, digits: 1, traps: [{ value: mva / x, hint: "The EMF is not 1 pu here: P = E V sin δ / X." }, { value: e / x, hint: "This is in per unit. Multiply it by the rating." }] },
    ],
    solution: [
      tex`In per unit $P = ${pf}$ and $Q = \sqrt{1 - ${pf}^2} = ${f(q, 4)}$. With the terminal voltage as reference, $I = P - jQ$:`,
      tex`$$E = V + jX_s I = 1 + ${x} \cdot ${f(q, 4)} + j\,${x} \cdot ${pf} = ${f(re, 4)} + ${f(im, 4)}j$$`,
      tex`$$|E| = ${f(e, 3)}\ \text{pu}, \qquad \delta = \arctan\frac{${f(im, 4)}}{${f(re, 4)}} = ${f(delta, 2)}^\circ$$`,
      tex`The active power is largest at a load angle of 90°: $$P_{max} = \frac{E V}{X_s} = \frac{${f(e, 3)}}{${x}} = ${f(e / x, 3)}\ \text{pu} = ${f((mva * e) / x, 1)}\ \text{MW}$$ The turbine cannot give that. It shows how far the machine is from losing step.`,
    ],
  };
}

function voltageDrop({ from, of }: Draw): Omit<Problem, "id"> {
  const v = of([70, 110, 150]);
  const p = from(0.3, 0.7, 0.02) * (v * v) / 200;
  const mw = Math.round(p);
  const pf = from(0.86, 0.98, 0.02);
  const r = from(3, 8, 0.5);
  const x = from(14, 30, 1);
  const q = mw * Math.tan(Math.acos(pf));
  const along = (r * mw + x * q) / v;
  const across = (x * mw - r * q) / v;
  const v1 = Math.hypot(v + along, across);
  const angle = Math.atan2(across, v + along) * DEG;
  return {
    title: "Voltage at the start of a line",
    chapter: "three-phase",
    text: [tex`A line with $R = ${r}\ \Omega$ and $X = ${x}\ \Omega$ per phase feeds a load of ${mw} MW with a power factor of ${pf} lagging. The voltage at the load is ${v} kV (line voltage). Neglect the capacitance of the line.`],
    ask: [
      { label: "Voltage at the start", unit: "kV", value: v1, digits: 2, tolerance: 0.002, traps: [{ value: v + (r * mw) / v, hint: "The reactive power causes a voltage drop in the reactance as well: X Q / V." }, { value: v + along, hint: "Close, but the part at right angles, (X P − R Q)/V, is missing." }, { value: v - along, hint: "The voltage at the start is higher than at the load here." }] },
      { label: "Angle by which it leads", unit: "degrees", value: angle, digits: 2, tolerance: 0.015 },
    ],
    solution: [
      tex`The load takes $Q = ${mw} \tan(\arccos ${pf}) = ${f(q, 2)}$ Mvar. With the voltage at the load as reference, in kV with MW and Mvar:`,
      tex`$$V_1 = V_2 + \frac{RP + XQ}{V_2} + j\,\frac{XP - RQ}{V_2} = ${v} + ${f(along, 3)} ${plus(across, 3)}j$$`,
      tex`$$|V_1| = ${f(v1, 2)}\ \text{kV}$$ $$\delta = \arctan\frac{${f(across, 3)}}{${f(v + along, 3)}} = ${f(angle, 2)}^\circ$$`,
    ],
  };
}

function admittance({ from }: Draw): Omit<Problem, "id"> {
  const [x12, x13, x23] = [from(0.05, 0.25, 0.01), from(0.05, 0.25, 0.01), from(0.05, 0.25, 0.01)];
  const [b12, b23] = [from(0.02, 0.1, 0.02), from(0.02, 0.1, 0.02)];
  const own = -1 / x12 - 1 / x23 + b12 / 2 + b23 / 2;
  return {
    title: "Elements of the Y-bus matrix",
    chapter: "network-model",
    text: [tex`Three buses are connected by lines without resistance: 1-2 with $x = ${x12}$ and total charging $b = ${b12}$, 1-3 with $x = ${x13}$ and no charging, and 2-3 with $x = ${x23}$ and $b = ${b23}$, all in per unit. All elements of the admittance matrix are imaginary, $Y_{ik} = jB_{ik}$.`],
    ask: [
      { label: "B22", unit: "pu", value: own, digits: 3, tolerance: 0.0005, traps: [{ value: -own, hint: "Check the sign: 1/(jx) is −j/x." }, { value: -1 / x12 - 1 / x23 + b12 + b23, hint: "Half of the charging of a line is at each of its ends." }, { value: -1 / x12 - 1 / x23, hint: "The charging of the lines is missing: half of b at each end." }] },
      { label: "B23", unit: "pu", value: 1 / x23, digits: 3, traps: [{ value: -1 / x23, hint: "An element off the diagonal is minus the admittance of the line, and that admittance is −j/x." }] },
    ],
    solution: [
      tex`On the diagonal is the sum of everything that is connected to bus 2: both lines, and half of the charging of each.`,
      tex`$$Y_{22} = \frac{1}{j${x12}} + \frac{1}{j${x23}} + j\frac{${b12}}{2} + j\frac{${b23}}{2} = ${f(own, 3)}j$$`,
      tex`Off the diagonal is minus the series admittance; the charging does not count: $$Y_{23} = -\frac{1}{j${x23}} = ${f(1 / x23, 3)}j$$`,
    ],
  };
}

function dcPowerFlow({ from }: Draw): Omit<Problem, "id"> {
  const [x12, x13, x23] = [from(0.05, 0.2, 0.05), from(0.05, 0.25, 0.05), from(0.1, 0.25, 0.05)];
  const [p2, p3] = [from(40, 120, 10), from(40, 160, 10)];
  const [b12, b13, b23] = [1 / x12, 1 / x13, 1 / x23];
  const [a, d] = [b12 + b23, b13 + b23];
  const det = a * d - b23 * b23;
  const t2 = (-d * p2 - b23 * p3) / 100 / det;
  const t3 = (-a * p3 - b23 * p2) / 100 / det;
  const flow = -100 * b12 * t2;
  return {
    title: "DC power flow with three buses",
    chapter: "power-flow",
    text: [tex`Bus 1 is the slack bus with angle 0. Bus 2 has a load of ${p2} MW and bus 3 one of ${p3} MW. The lines have the reactances $x_{12} = ${x12}$, $x_{13} = ${x13}$ and $x_{23} = ${x23}$ pu on 100 MVA. Use the DC power flow.`],
    ask: [
      { label: "Angle of bus 2", unit: "degrees", value: t2 * DEG, digits: 3, traps: [{ value: t2, hint: "This is in radians; the question asks for degrees." }, { value: -t2 * DEG, hint: "A bus with only a load lies behind the slack bus: the angle is negative." }] },
      { label: "Angle of bus 3", unit: "degrees", value: t3 * DEG, digits: 3, traps: [{ value: t3, hint: "This is in radians; the question asks for degrees." }, { value: -t3 * DEG, hint: "A bus with only a load lies behind the slack bus: the angle is negative." }] },
      { label: "Flow on the line from bus 1 to bus 2", unit: "MW", value: flow, digits: 2, traps: [{ value: -flow, hint: "Asked is the flow from bus 1 to bus 2, so (θ1 − θ2)/x." }] },
    ],
    solution: [
      tex`The loads are negative injections. Without the row and column of the slack bus, $P = B\theta$ is`,
      tex`$$\begin{bmatrix} ${f(-p2 / 100, 2)} \\ ${f(-p3 / 100, 2)} \end{bmatrix} = \begin{bmatrix} ${f(a, 3)} & ${f(-b23, 3)} \\ ${f(-b23, 3)} & ${f(d, 3)} \end{bmatrix} \begin{bmatrix} \theta_2 \\ \theta_3 \end{bmatrix}$$`,
      tex`$$\theta_2 = ${f(t2, 5)}\ \text{rad} = ${f(t2 * DEG, 3)}^\circ$$ $$\theta_3 = ${f(t3, 5)}\ \text{rad} = ${f(t3 * DEG, 3)}^\circ$$`,
      tex`$$P_{12} = 100 \cdot \frac{\theta_1 - \theta_2}{x_{12}} = 100 \cdot \frac{${f(-t2, 5)}}{${x12}} = ${f(flow, 2)}\ \text{MW}$$`,
    ],
  };
}

function newton({ from }: Draw): Omit<Problem, "id"> {
  const x = from(0.1, 0.3, 0.02);
  const p = from(0.4, 1, 0.05);
  const q = from(0.1, 0.4, 0.05);
  const angle = -p * x * DEG;
  const v = 1 - q * x;
  return {
    title: "One iteration of Newton-Raphson",
    chapter: "power-flow",
    text: [tex`Bus 1 is the slack bus with $V_1 = 1\angle 0^\circ$. A line with $x = ${x}$ pu and no resistance or charging connects it to bus 2, where a load takes $P = ${p}$ and $Q = ${q}$ pu. Start from $V_2 = 1$ and $\theta_2 = 0$, and do one iteration.`],
    ask: [
      { label: "Angle of bus 2 after one iteration", unit: "degrees", value: angle, digits: 3, traps: [{ value: angle / DEG, hint: "This is in radians; the question asks for degrees." }, { value: -angle, hint: "A load is a negative injection, so the mismatch of P is negative." }] },
      { label: "Voltage of bus 2 after one iteration", unit: "pu", value: v, digits: 4, tolerance: 0.0005, traps: [{ value: 1 + q * x, hint: "A load is a negative injection, so the mismatch of Q is negative." }] },
    ],
    solution: [
      tex`With $B = 1/x = ${f(1 / x, 4)}$, the injections at bus 2 are $P_2 = V_2 V_1 B \sin\theta_2$ and $Q_2 = V_2^2 B - V_2 V_1 B \cos\theta_2$. At the start both are 0, so the mismatches, given minus calculated, are $\Delta P = ${f(-p, 2)}$ and $\Delta Q = ${f(-q, 2)}$.`,
      tex`$$J = \begin{bmatrix} V_1 V_2 B \cos\theta_2 & V_1 B \sin\theta_2 \\ V_1 V_2 B \sin\theta_2 & 2 V_2 B - V_1 B \cos\theta_2 \end{bmatrix} = \begin{bmatrix} ${f(1 / x, 4)} & 0 \\ 0 & ${f(1 / x, 4)} \end{bmatrix}$$`,
      tex`$$\Delta\theta_2 = ${f(-p, 2)} \cdot ${x} = ${f(-p * x, 4)}\ \text{rad} = ${f(angle, 3)}^\circ$$ $$V_2 = 1 ${plus(-q, 2)} \cdot ${x} = ${f(v, 4)}\ \text{pu}$$`,
    ],
  };
}

function parallelLines({ from }: Draw): Omit<Problem, "id"> {
  const x1 = from(0.05, 0.12, 0.01);
  const x2 = Number((x1 + from(0.02, 0.12, 0.02)).toFixed(4));
  const r1 = from(150, 300, 10);
  const r2 = from(120, 300, 10);
  const share = x2 / (x1 + x2);
  const [most1, most2] = [r1 / share, r2 / (1 - share)];
  const most = Math.min(most1, most2);
  const secure = Math.min(most, r1, r2);
  return {
    title: "Two parallel lines and N-1",
    chapter: "security",
    text: [tex`Two parallel lines carry power from a power plant to a city. Line A has $x = ${x1}$ pu and a rating of ${r1} MW, line B $x = ${x2}$ pu and ${r2} MW. Use the DC power flow.`],
    ask: [
      { label: "Share of the power on line A", unit: "%", value: 100 * share, digits: 1, traps: [{ value: 100 * (1 - share), hint: "This is the share of line B. The line with the smaller reactance carries more." }] },
      { label: "Largest transport with both lines", unit: "MW", value: most, digits: 1, traps: [{ value: r1 + r2, hint: "The ratings do not simply add up: the reactances decide the division, so one line is full before the other." }, { value: Math.max(most1, most2), hint: "At this transport the other line is overloaded already." }] },
      { label: "Largest transport that is N-1 secure", unit: "MW", value: secure, digits: 1, traps: [{ value: Math.max(r1, r2), hint: "Any of the two lines can fail, also the stronger one." }] },
    ],
    solution: [
      tex`The angle over both lines is the same, so the flows are inversely proportional to the reactances: $$\frac{P_A}{P} = \frac{x_B}{x_A + x_B} = \frac{${x2}}{${f(x1 + x2, 2)}} = ${f(100 * share, 1)}\ \%$$`,
      tex`Line A is full at $${r1}/${f(share, 4)} = ${f(most1, 1)}$ MW, line B at $${r2}/${f(1 - share, 4)} = ${f(most2, 1)}$ MW. The smaller of the two counts: ${f(most, 1)} MW.`,
      tex`After an outage the other line carries everything. That has to fit on either line, and the limit with both lines still holds: $$\min(${r1},\ ${r2},\ ${f(most, 1)}) = ${f(secure, 1)}\ \text{MW}$$`,
    ],
  };
}

function collapse({ from }: Draw): Omit<Problem, "id"> {
  const x = from(0.1, 0.4, 0.02);
  const pf = from(0.85, 0.99, 0.01);
  const sin = Math.sqrt(1 - pf * pf);
  const p = pf / (2 * x * (1 + sin));
  const v = 1 / Math.sqrt(2 * (1 + sin));
  return {
    title: "The largest load",
    chapter: "security",
    text: [tex`A source of 1 pu feeds a load through a reactance of $x = ${x}$ pu on 100 MVA. The load grows with a constant power factor of ${pf} lagging until there is no solution any more.`],
    ask: [
      { label: "Largest load", unit: "MW", value: 100 * p, digits: 1, traps: [{ value: 50 / x, hint: "This is the largest load with a power factor of 1. Reactive power lowers it." }, { value: 100 / x, hint: "This would need the voltage at the load to stay at 1 pu." }] },
      { label: "Voltage at that load", unit: "pu", value: v, digits: 4, traps: [{ value: Math.SQRT1_2, hint: "This is the voltage for a power factor of 1." }] },
    ],
    solution: [
      tex`With $Q = P\tan\varphi$, the voltage follows from $V^4 + (2xP\tan\varphi - 1)V^2 + x^2P^2(1 + \tan^2\varphi) = 0$. At the nose of the PV curve the two solutions for $V^2$ are equal, which gives`,
      tex`$$P_\text{max} = \frac{\cos\varphi}{2x(1 + \sin\varphi)} = \frac{${pf}}{2 \cdot ${x} \cdot (1 + ${f(sin, 4)})} = ${f(p, 4)}\ \text{pu} = ${f(100 * p, 1)}\ \text{MW}$$`,
      tex`$$V = \frac{1}{\sqrt{2(1 + \sin\varphi)}} = ${f(v, 4)}\ \text{pu}$$`,
    ],
  };
}

function gridFault({ from, of }: Draw): Omit<Problem, "id"> {
  const sk = from(500, 3000, 250);
  const sn = of([25, 40, 63]);
  const uk = from(8, 14, 1);
  const [v1, v2] = of([[110, 20], [150, 36], [70, 15]] as const);
  const [grid, own] = [100 / sk, uk / sn];
  const x = grid + own;
  const base = 100 / (Math.sqrt(3) * v2);
  return {
    title: "Three-phase short circuit behind a transformer",
    chapter: "short-circuit-python",
    text: [tex`A ${v1} kV grid with a short-circuit power of ${sk} MVA feeds a transformer of ${sn} MVA, ${v1}/${v2} kV, with a short-circuit voltage of ${uk} %. A three-phase short circuit happens at the ${v2} kV side. The voltage before the fault is 1 pu, and resistances are neglected. Use a base power of 100 MVA.`],
    ask: [
      { label: "Total reactance up to the fault", unit: "pu", value: x, digits: 4, traps: [{ value: own, hint: "This is the transformer alone. The grid has a reactance too: 100 MVA divided by its short-circuit power." }, { value: grid + uk / 100, hint: "Move the short-circuit voltage of the transformer to a base of 100 MVA first." }] },
      { label: "Short-circuit current", unit: "kA", value: base / x, digits: 2, traps: [{ value: (base * Math.sqrt(3)) / x, hint: "The base current is S / (√3 V)." }, { value: 100 / (Math.sqrt(3) * v1) / x, hint: `Use the base current of the ${v2} kV side, where the fault is.` }] },
      { label: "Short-circuit power at the fault", unit: "MVA", value: 100 / x, digits: 0 },
    ],
    solution: [
      tex`$$x_\text{grid} = \frac{100}{${sk}} = ${f(grid, 4)}\ \text{pu}$$ $$x_T = ${f(uk / 100, 2)} \cdot \frac{100}{${sn}} = ${f(own, 4)}\ \text{pu}$$`,
      tex`Together $${f(x, 4)}$ pu, so the current is $1/${f(x, 4)} = ${f(1 / x, 3)}$ pu.`,
      tex`$$I_\text{base} = \frac{100}{\sqrt{3} \cdot ${v2}} = ${f(base, 3)}\ \text{kA}$$ $$I_k = ${f(1 / x, 3)} \cdot ${f(base, 3)} = ${f(base / x, 2)}\ \text{kA}$$`,
      tex`The short-circuit power is $100 / ${f(x, 4)} = ${f(100 / x, 0)}$ MVA.`,
    ],
  };
}

function groundFault({ from }: Draw): Omit<Problem, "id"> {
  const x1 = from(0.1, 0.25, 0.01);
  const x2 = Number((x1 + from(0, 0.04, 0.01)).toFixed(4));
  const x0 = from(0.04, 0.1, 0.01);
  const xn = from(0.02, 0.1, 0.01);
  const sum = x1 + x2 + x0 + 3 * xn;
  return {
    title: "One phase to ground",
    chapter: "short-circuit-python",
    text: [tex`A generator without load has $X_1 = ${x1}$, $X_2 = ${x2}$ and $X_0 = ${x0}$ pu. Its neutral is grounded through a reactor of $X_n = ${xn}$ pu. The voltage is 1 pu when phase a touches ground at its terminals.`],
    ask: [
      { label: "Positive-sequence current", unit: "pu", value: 1 / sum, digits: 4, traps: [{ value: 1 / (x1 + x2 + x0 + xn), hint: "The current of three phases flows through the neutral, so the reactor counts three times." }, { value: 1 / x1, hint: "This is the current of a three-phase fault. Here the three sequence networks are in series." }] },
      { label: "Current in phase a", unit: "pu", value: 3 / sum, digits: 3, traps: [{ value: 1 / sum, hint: "This is one sequence. Phase a is the sum of the three, which are equal." }] },
      { label: "Current of a three-phase fault", unit: "pu", value: 1 / x1, digits: 3, traps: [{ value: 1 / (x1 + xn), hint: "In a balanced fault no current flows through the neutral, so the reactor does not count." }] },
    ],
    solution: [
      tex`For one phase to ground the sequence networks are in series, and the reactor counts three times in the zero sequence:`,
      tex`$$I_1 = I_2 = I_0 = \frac{1}{X_1 + X_2 + X_0 + 3X_n} = \frac{1}{${x1} + ${x2} + ${x0} + 3 \cdot ${xn}} = ${f(1 / sum, 4)}\ \text{pu}$$`,
      tex`$$I_a = I_1 + I_2 + I_0 = 3 \cdot ${f(1 / sum, 4)} = ${f(3 / sum, 3)}\ \text{pu}$$`,
      tex`A three-phase fault has only the positive sequence: $1/${x1} = ${f(1 / x1, 3)}$ pu.`,
    ],
  };
}

function cheapest({ from }: Draw): Omit<Problem, "id"> {
  const [b1, c1] = [from(8, 14, 0.5), from(0.01, 0.03, 0.005)];
  const [b2, c2] = [from(8, 14, 0.5), from(0.01, 0.03, 0.005)];
  const demand = from(300, 600, 20);
  const lambda = (demand + b1 / (2 * c1) + b2 / (2 * c2)) / (1 / (2 * c1) + 1 / (2 * c2));
  const [p1, p2] = [(lambda - b1) / (2 * c1), (lambda - b2) / (2 * c2)];
  const cost = (p: number, q: number) => b1 * p + c1 * p * p + b2 * q + c2 * q * q;
  return {
    title: "Economic dispatch of two units",
    chapter: "/engineer/economic-dispatch",
    text: [tex`Two units have the costs $C_1 = ${b1} P_1 + ${c1} P_1^2$ and $C_2 = ${b2} P_2 + ${c2} P_2^2$, in € per hour with $P$ in MW. Together they serve ${demand} MW. Neglect limits and losses.`],
    ask: [
      { label: "Marginal cost of the system", unit: "€/MWh", value: lambda, digits: 3, tolerance: 0.002, traps: [{ value: cost(p1, p2) / demand, hint: "This is the average cost. The marginal cost is that of the next MWh: the derivative." }, { value: (demand + b1 / c1 + b2 / c2) / (1 / c1 + 1 / c2), hint: "The derivative of cP² is 2cP: the factor 2 is missing." }] },
      { label: "Output of unit 1", unit: "MW", value: p1, digits: 1, traps: [{ value: p2, hint: "This is the output of unit 2." }] },
      { label: "Output of unit 2", unit: "MW", value: p2, digits: 1, traps: [{ value: p1, hint: "This is the output of unit 1." }] },
    ],
    solution: [
      tex`At the cheapest dispatch the marginal costs are equal: $${b1} + ${f(2 * c1, 2)} P_1 = ${b2} + ${f(2 * c2, 2)} P_2 = \lambda$. With $P_1 + P_2 = ${demand}$:`,
      tex`$$\lambda = \frac{${demand} + ${b1}/${f(2 * c1, 2)} + ${b2}/${f(2 * c2, 2)}}{1/${f(2 * c1, 2)} + 1/${f(2 * c2, 2)}} = ${f(lambda, 3)}\ \text{€/MWh}$$`,
      tex`$$P_1 = \frac{${f(lambda, 3)} - ${b1}}{${f(2 * c1, 2)}} = ${f(p1, 1)}\ \text{MW}$$ $$P_2 = \frac{${f(lambda, 3)} - ${b2}}{${f(2 * c2, 2)}} = ${f(p2, 1)}\ \text{MW}$$`,
    ],
  };
}

function droop({ from, of }: Draw): Omit<Problem, "id"> {
  const hz = of([50, 60]);
  const [rated1, rated2] = [from(100, 300, 50), from(350, 600, 50)];
  const [r1, r2] = of([[4, 5], [3, 5], [5, 4], [4, 6], [5, 3], [6, 4]] as const);
  // Half loaded, with room for the change.
  const [p1, p2] = [rated1 / 2, rated2 / 2];
  const change = from(20, 60, 5);
  const [k1, k2] = [rated1 / ((r1 / 100) * hz), rated2 / ((r2 / 100) * hz)];
  const df = change / (k1 + k2);
  return {
    title: "Two generators with droop",
    chapter: "/engineer/frequency-control",
    text: [
      tex`Two generators feed a grid of ${hz} Hz. The first is rated ${rated1} MW with a droop of ${r1} % and gives ${p1} MW. The second is rated ${rated2} MW with a droop of ${r2} % and gives ${p2} MW. The load grows by ${change} MW, and does not depend on the frequency.`,
      "At which frequency does the grid settle, and how much does each generator give then?",
    ],
    ask: [
      { label: "Drop of the frequency", unit: "Hz", value: df, digits: 4, traps: [{ value: change / ((rated1 + rated2) / (((r1 + r2) / 200) * hz)), hint: "The droops do not average. Take the MW per Hz of each generator, and add those." }] },
      { label: "Output of generator 1", unit: "MW", value: p1 + k1 * df, digits: 2, tolerance: 0.003, traps: [{ value: k1 * df, hint: "This is the change. Add what it gave before." }, { value: p1 + (change * rated1) / (rated1 + rated2), hint: "They only share by their ratings if their droops are the same." }] },
      { label: "Output of generator 2", unit: "MW", value: p2 + k2 * df, digits: 2, tolerance: 0.003, traps: [{ value: k2 * df, hint: "This is the change. Add what it gave before." }] },
    ],
    solution: [
      tex`$$K_1 = \frac{${rated1}}{${r1 / 100} \cdot ${hz}} = ${f(k1, 2)}\ \text{MW/Hz}, \qquad K_2 = \frac{${rated2}}{${r2 / 100} \cdot ${hz}} = ${f(k2, 2)}\ \text{MW/Hz}$$`,
      tex`$$\Delta f = \frac{-${change}}{${f(k1, 2)} + ${f(k2, 2)}} = -${f(df, 4)}\ \text{Hz}$$`,
      tex`The grid settles at $${hz} - ${f(df, 4)} = ${f(hz - df, 3)}$ Hz, and the generators give:`,
      tex`$$P_1 = ${p1} + ${f(k1, 2)} \cdot ${f(df, 4)} = ${f(p1 + k1 * df, 2)}\ \text{MW}, \qquad P_2 = ${p2} + ${f(k2, 2)} \cdot ${f(df, 4)} = ${f(p2 + k2 * df, 2)}\ \text{MW}$$`,
      `Together that is ${change} MW more than before.`,
    ],
  };
}

function motor({ from, of }: Draw): Omit<Problem, "id"> {
  const poles = of([2, 4, 6, 8]);
  const hz = of([50, 60]);
  const sync = (120 * hz) / poles;
  const speed = Math.round((sync * (1 - from(0.02, 0.05, 0.005))) / 5) * 5;
  const input = from(8, 60, 1);
  const stator = Math.round(input * from(2, 4, 0.5)) * 10;
  const rest = Math.round(input * from(1.5, 2.5, 0.5)) * 10;
  const slip = (sync - speed) / sync;
  const gap = 1000 * input - stator;
  const rotor = slip * gap;
  const shaft = gap - rotor - rest;
  const omega = (speed * Math.PI) / 30;
  const torque = shaft / omega;
  return {
    title: "Induction motors",
    chapter: "/engineer/induction-motor",
    text: [
      tex`A three-phase induction motor with ${poles} poles, on a grid of ${hz} Hz, runs at ${speed} rpm and takes ${input} kW. Its stator winding loses ${stator} W, and friction, iron and stray losses are ${rest} W together.`,
      "What is the slip, how much is lost in the rotor winding, and what are the power and the torque at the shaft?",
    ],
    ask: [
      { label: "Slip", unit: "%", value: 100 * slip, digits: 2, traps: [{ value: (100 * (sync - speed)) / speed, hint: "Divide by the synchronous speed, not by the speed of the rotor." }] },
      { label: "Loss in the rotor winding", unit: "W", value: rotor, digits: 0, traps: [{ value: slip * 1000 * input, hint: "The slip is a share of the air-gap power: take off the loss of the stator first." }] },
      { label: "Power at the shaft", unit: "kW", value: shaft / 1000, digits: 2, traps: [{ value: (gap - rotor) / 1000, hint: "This is all of the mechanical power. Friction, iron and stray losses are still in it." }] },
      { label: "Torque at the shaft", unit: "Nm", value: torque, digits: 1, traps: [{ value: shaft / speed, hint: "The speed has to be in rad/s: 2π n / 60." }] },
    ],
    solution: [
      tex`$$n_s = \frac{120 \cdot ${hz}}{${poles}} = ${f(sync, 0)}\ \text{rpm}, \qquad s = \frac{${f(sync, 0)} - ${speed}}{${f(sync, 0)}} = ${f(100 * slip, 2)}\ \%$$`,
      tex`Over the air gap goes $${1000 * input} - ${stator} = ${f(gap, 0)}$ W. The rotor winding loses the share $s$ of it:`,
      tex`$$P_\text{rotor} = ${f(slip, 4)} \cdot ${f(gap, 0)} = ${f(rotor, 0)}\ \text{W}$$`,
      tex`$$P_\text{shaft} = ${f(gap, 0)} - ${f(rotor, 0)} - ${rest} = ${f(shaft, 0)}\ \text{W}$$`,
      tex`$$T = \frac{P_\text{shaft}}{2\pi n / 60} = \frac{${f(shaft, 0)}}{${f(omega, 2)}} = ${f(torque, 1)}\ \text{Nm}$$`,
    ],
  };
}

function clearing({ from, of }: Draw): Omit<Problem, "id"> {
  const h = from(3, 8, 0.5);
  const hz = of([50, 60]);
  const pm = from(0.6, 1, 0.05);
  const pmax = Number((pm * from(1.7, 2.6, 0.1)).toFixed(2));
  const start = Math.asin(pm / pmax);
  const limit = Math.PI - start;
  const cos = (pm / pmax) * (limit - start) + Math.cos(limit);
  const angle = Math.acos(cos);
  const time = Math.sqrt((2 * h * (angle - start)) / (Math.PI * hz * pm));
  return {
    title: "Critical clearing time",
    chapter: "/engineer/transient-stability",
    text: [tex`A generator with $H = ${h}$ s feeds $P_m = ${pm}$ pu into a strong ${hz} Hz grid. The largest power that can be transferred is $P_\text{max} = ${pmax}$ pu. At a three-phase fault at its terminals no power leaves the machine. After the fault is cleared the network is as before. Neglect damping.`],
    ask: [
      { label: "Angle before the fault", unit: "°", value: start * DEG, digits: 2, traps: [{ value: Math.acos(pm / pmax) * DEG, hint: "The power is Pmax sin δ, with a sine." }] },
      { label: "Critical clearing angle", unit: "°", value: angle * DEG, digits: 2, traps: [{ value: limit * DEG, hint: "This is the largest angle of the swing. The fault must be cleared before it, so that the rotor has room to brake." }] },
      { label: "Critical clearing time", unit: "s", value: time, digits: 3, traps: [{ value: time * Math.sqrt(DEG), hint: "Use the angles in radians." }, { value: Math.sqrt((2 * h * angle) / (Math.PI * hz * pm)), hint: "The rotor starts from the angle before the fault, not from zero." }] },
    ],
    solution: [
      tex`$$\delta_0 = \arcsin\frac{${pm}}{${pmax}} = ${f(start * DEG, 2)}^\circ = ${f(start, 4)}\ \text{rad}, \qquad \delta_\text{max} = 180^\circ - \delta_0 = ${f(limit, 4)}\ \text{rad}$$`,
      tex`The area in which the rotor speeds up, $P_m(\delta_c - \delta_0)$, must be equal to the one in which it brakes, up to $\delta_\text{max}$:`,
      tex`$$\cos\delta_c = \frac{P_m}{P_\text{max}}(\delta_\text{max} - \delta_0) + \cos\delta_\text{max} = ${f(pm / pmax, 4)} \cdot ${f(limit - start, 4)} ${plus(Math.cos(limit), 4)} = ${f(cos, 4)}$$ $$\delta_c = ${f(angle * DEG, 2)}^\circ = ${f(angle, 4)}\ \text{rad}$$`,
      tex`During the fault the acceleration is constant, $\pi f P_m / H$, so`,
      tex`$$t_c = \sqrt{\frac{2H(\delta_c - \delta_0)}{\pi f P_m}} = \sqrt{\frac{2 \cdot ${h} \cdot ${f(angle - start, 4)}}{\pi \cdot ${hz} \cdot ${pm}}} = ${f(time, 3)}\ \text{s}$$`,
    ],
  };
}

function congestion({ from }: Draw): Omit<Problem, "id"> {
  const cheap = from(10, 30, 1);
  const dear = cheap + from(8, 30, 1);
  const limit = from(60, 150, 5);
  // Between these, both units run and the line is full.
  const demand = from(Math.ceil(0.16 * limit) * 10, Math.floor(0.24 * limit) * 10, 10);
  const [p1, p2] = [3 * limit - demand, 2 * demand - 3 * limit];
  const price = 2 * dear - cheap;
  const rent = demand * price - p1 * cheap - p2 * dear;
  return {
    title: "Prices with a full line",
    chapter: "/engineer/locational-prices",
    text: [tex`Buses 1, 2 and 3 are connected by three lines with the same reactance. Unit 1 at bus 1 costs ${cheap} €/MWh and unit 2 at bus 2 costs ${dear} €/MWh; both are large enough. The load of ${demand} MW is at bus 3. Line 1-3 can carry ${limit} MW, the others have no limit. Use the linear (DC) power flow.`],
    ask: [
      { label: "Output of unit 1", unit: "MW", value: p1, digits: 0, traps: [{ value: 1.5 * limit, hint: "Unit 2 also sends a part of its output over line 1-3." }, { value: limit, hint: "Unit 1 also reaches the load through bus 2: only two thirds of its output flow over line 1-3." }] },
      { label: "Price at bus 3", unit: "€/MWh", value: price, digits: 0, traps: [{ value: dear, hint: "If unit 2 alone made one MW more, line 1-3 would be overloaded. Unit 1 has to go down as well." }, { value: cheap, hint: "Unit 1 cannot make more: line 1-3 is full." }] },
      { label: "Congestion rent", unit: "€/h", value: rent, digits: 0, traps: [{ value: (price - cheap) * limit, hint: "Power arrives over line 2-3 too. Take what the load pays less what the units receive." }] },
    ],
    solution: [
      tex`The path 1-3 has half the reactance of the path 1-2-3, so two thirds of the output of unit 1 flow over line 1-3. Of unit 2 it is one third. With line 1-3 full:`,
      tex`$$\tfrac{2}{3} P_1 + \tfrac{1}{3} P_2 = ${limit}, \qquad P_1 + P_2 = ${demand}$$ $$P_1 = 3 \cdot ${limit} - ${demand} = ${p1}\ \text{MW}, \quad P_2 = ${p2}\ \text{MW}$$`,
      tex`One MW more at bus 3 may not change the flow on line 1-3: $\tfrac{2}{3} \Delta P_1 + \tfrac{1}{3} \Delta P_2 = 0$ and $\Delta P_1 + \Delta P_2 = 1$, so $\Delta P_2 = 2$ and $\Delta P_1 = -1$. The price is`,
      tex`$$2 \cdot ${dear} - ${cheap} = ${price}\ \text{€/MWh}$$`,
      tex`The load pays this price. The prices at buses 1 and 2 are the costs of their units, which are what these receive:`,
      tex`$$${demand} \cdot ${price} - ${p1} \cdot ${cheap} - ${p2} \cdot ${dear} = ${f(rent, 0)}\ \text{€/h}$$`,
    ],
  };
}

/** The phases next to each other, with bundles of two. */
function lineGeometry({ from, of }: Draw): Omit<Problem, "id"> {
  const d = from(6, 12, 0.5);
  const cm = from(30, 50, 5);
  const radius = from(10, 17, 0.1);
  const gmr = Number((0.81 * radius).toFixed(1));
  const hz = of([50, 60]);
  const gmd = Math.cbrt(2) * d;
  const bundle = (mm: number) => Math.sqrt((mm / 1000) * (cm / 100));
  const k = 2 * Math.PI * hz * 2e-4;
  const x = (mm: number) => k * Math.log(gmd / bundle(mm));
  const nf = (mm: number) => (2 * Math.PI * EPSILON * 1e12) / Math.log(gmd / bundle(mm));
  return {
    title: "Reactance and capacitance of a line",
    chapter: "/engineer/line-parameters",
    text: [tex`The three phases of a transposed ${hz} Hz line hang next to each other at the same height, ${d} m apart. Each phase is a bundle of two conductors, ${cm} cm apart. A conductor has a radius of ${radius} mm and a geometric mean radius (GMR) of ${gmr} mm. Neglect the ground.`],
    ask: [
      { label: "Geometric mean distance", unit: "m", value: gmd, digits: 3, tolerance: 0.005, traps: [{ value: d, hint: "The outer phases are twice as far apart: take the cube root of the three distances." }, { value: (4 * d) / 3, hint: "This is the ordinary average. The geometric mean is the cube root of the product." }] },
      { label: "Reactance per phase", unit: "Ω/km", value: x(gmr), digits: 4, tolerance: 0.005, traps: [{ value: k * Math.log((1000 * gmd) / gmr), hint: "This is a line without bundles. The GMR of the bundle is √(GMR · distance)." }, { value: x(radius), hint: "Take the GMR for the reactance; the radius is for the capacitance." }] },
      { label: "Capacitance per phase", unit: "nF/km", value: nf(radius), digits: 3, tolerance: 0.005, traps: [{ value: nf(gmr), hint: "Take the radius for the capacitance: the charge sits on the surface. The GMR is for the reactance." }, { value: nf(radius) / 2, hint: "This is half of it: between a phase and neutral it is 2π ε₀ / ln(GMD/r)." }] },
    ],
    solution: [
      tex`$$\text{GMD} = \sqrt[3]{${d} \cdot ${d} \cdot ${2 * d}} = ${f(gmd, 3)}\ \text{m}$$`,
      tex`Two conductors act as one with the geometric mean of the GMR and their distance. For the capacitance it is the same with the radius:`,
      tex`$$\text{GMR}_\text{b} = \sqrt{${f(gmr / 1000, 4)} \cdot ${f(cm / 100, 2)}} = ${f(bundle(gmr), 5)}\ \text{m}$$ $$r_\text{b} = \sqrt{${f(radius / 1000, 4)} \cdot ${f(cm / 100, 2)}} = ${f(bundle(radius), 5)}\ \text{m}$$`,
      tex`$$X' = 2\pi \cdot ${hz} \cdot 2 \cdot 10^{-4} \cdot \ln\frac{${f(gmd, 3)}}{${f(bundle(gmr), 5)}} = ${f(x(gmr), 4)}\ \Omega/\text{km}$$`,
      tex`$$C' = \frac{55.63}{\ln(${f(gmd, 3)}/${f(bundle(radius), 5)})} = ${f(nf(radius), 3)}\ \text{nF/km}$$`,
    ],
  };
}

/** A parabola, and only the heat changes the length: the elastic stretch is for the calculator. */
function sagging({ from }: Draw): Omit<Problem, "id"> {
  const span = from(200, 400, 10);
  const w = from(8, 20, 0.5);
  const sag1 = (span / 100) ** 2 * 0.6;
  // A round tension that gives a sag of about that size.
  const h = Math.round((w * span ** 2) / (8 * sag1) / 500) / 2;
  const alpha = from(18, 23, 0.5);
  const warmer = from(30, 60, 5);
  const sag = (w * span ** 2) / (8000 * h);
  const extra = (8 * sag ** 2) / (3 * span);
  const long = span + extra;
  const growth = long * alpha * 1e-6 * warmer;
  const hot = Math.sqrt((3 * span * (extra + growth)) / 8);
  return {
    title: "Sag of an overhead line",
    chapter: "/engineer/sag-tension",
    text: [tex`A conductor weighs ${w} N/m and hangs between two supports at the same height, ${span} m apart. Its horizontal tension is ${h} kN. It then gets ${warmer} °C warmer, with an expansion of $${alpha} \cdot 10^{-6}$ per °C. Use a parabola and neglect the elastic stretch.`],
    ask: [
      { label: "Sag before", unit: "m", value: sag, digits: 3, tolerance: 0.005, traps: [{ value: 4 * sag, hint: "In w S²/(8H) the span is the whole distance between the supports. With half of it, the formula is w x²/(2H)." }] },
      { label: "Conductor length before", unit: "m", value: long, digits: 3, tolerance: 0.00005, traps: [{ value: span, hint: "The conductor is a little longer than the span: add 8D²/(3S)." }] },
      { label: "Sag when warm", unit: "m", value: hot, digits: 3, tolerance: 0.005, traps: [{ value: sag + growth, hint: "The sag grows much more than the length. Take the new length, and from it the new sag." }, { value: sag * (1 + alpha * 1e-6 * warmer), hint: "The length grows by α Δθ, not the sag. Take the new length, and from it the new sag." }] },
    ],
    solution: [
      tex`$$D_1 = \frac{w S^2}{8H} = \frac{${w} \cdot ${span}^2}{8 \cdot ${f(1000 * h, 0)}} = ${f(sag, 3)}\ \text{m}$$`,
      tex`$$L_1 = S + \frac{8 D_1^2}{3S} = ${span} + \frac{8 \cdot ${f(sag, 3)}^2}{3 \cdot ${span}} = ${f(long, 3)}\ \text{m}$$`,
      tex`The heat makes it longer:`,
      tex`$$\Delta L = L_1\,\alpha\,\Delta\theta = ${f(long, 3)} \cdot ${alpha} \cdot 10^{-6} \cdot ${warmer} = ${f(growth, 3)}\ \text{m}$$`,
      tex`So it is now ${f(extra + growth, 3)} m longer than the span, and`,
      tex`$$D_2 = \sqrt{\frac{3S\,(L_2 - S)}{8}} = \sqrt{\frac{3 \cdot ${span} \cdot ${f(extra + growth, 3)}}{8}} = ${f(hot, 3)}\ \text{m}$$`,
      tex`A growth of ${f(1000 * growth, 0)} mm lowers the conductor by ${f(hot - sag, 2)} m. In reality it is less: the tension falls, so the conductor also shrinks back a part of the way. The calculator counts that too.`,
    ],
  };
}

const KINDS = {
  "per-unit": lineInPerUnit,
  transformer,
  "transformer-tests": transformerTest,
  current,
  compensation,
  "line-geometry": lineGeometry,
  sag: sagging,
  "cable-voltage-drop": cable,
  "voltage-drop": voltageDrop,
  "symmetrical-components": components,
  "induction-motor": motor,
  "synchronous-generator": generator,
  "y-bus": admittance,
  "dc-power-flow": dcPowerFlow,
  "newton-raphson": newton,
  "n-1": parallelLines,
  collapse,
  "short-circuit": gridFault,
  "ground-fault": groundFault,
  "relay-grading": relays,
  "clearing-time": clearing,
  droop,
  dispatch: cheapest,
  congestion,
};

export type Kind = keyof typeof KINDS;

export function practiceSet(set: number): Problem[] {
  return (Object.keys(KINDS) as Kind[]).map((id) => problemOf(id, set));
}

/** One problem of a set. */
export function problemOf(id: Kind, set: number): Problem {
  return { id, ...KINDS[id](drawer(`practice ${set} ${id}`)) };
}

/** The set in an address; the first if there is none. */
export function setOf(value: unknown): number {
  const n = typeof value === "string" && /^\d{1,4}$/.test(value) ? Number(value) : 1;
  return Math.max(1, n);
}

export type Verdict = { right: true } | { right: false; hint: string | null };

/** Factors between units, and between a fraction and a percentage. */
const UNITS = [10, 100, 1000, 1e6];

export function judge(answer: number, { value, unit, tolerance = 0.01, traps = [] }: Pick<Ask, "value" | "tolerance" | "traps"> & Partial<Pick<Ask, "unit">>): Verdict {
  const near = (to: number, within = tolerance) => Math.abs(answer - to) <= within * Math.abs(to);
  if (near(value)) return { right: true };
  const trap = traps.find((t) => near(t.value));
  if (trap) return { right: false, hint: trap.hint };
  if (near(-value)) return { right: false, hint: "The size is right; check the sign." };
  if ((unit === "°" || unit === "degrees") && near(value / DEG)) return { right: false, hint: "This is in radians; the question asks for degrees." };
  if (near(value, 0.05)) return { right: false, hint: "Close. Keep more digits on the way: rounding may be the difference." };
  const factor = UNITS.find((k) => near(value * k) || near(value / k));
  return { right: false, hint: factor ? `The digits are right, but it is a factor of ${factor.toLocaleString("en")} off: check the units.` : null };
}
