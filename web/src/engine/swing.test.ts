import { describe, expect, it } from "vitest";
import { randomFrom } from "./assignment";
import { check, inertia, pointByPoint, readValue, simulate, study, type Swing } from "./swing";

const DEG = 180 / Math.PI;
/** A machine with two lines to a strong grid, and a fault on one of them. */
const BOOK: Swing = { h: 5, hz: 60, pm: 1, before: 2.1, during: 0.808, after: 1.5 };

/** Simulated with nothing but the swing equation in small steps of another method: does the rotor come back? */
function comesBack(s: Swing, clearing: number): boolean {
  const m = s.h / (Math.PI * s.hz);
  const dt = 2e-4;
  let delta = Math.asin(s.pm / s.before);
  let speed = 0;
  for (let i = 0; i * dt < clearing + 20; i++) {
    const pmax = i * dt < clearing ? s.during : s.after;
    speed += (dt * (s.pm - pmax * Math.sin(delta))) / m;
    delta += dt * speed;
    if (delta > 2 * Math.PI) return false;
  }
  return true;
}

function random(seed: string): Swing {
  const r = randomFrom(seed);
  const before = 1.2 + 1.5 * r();
  const after = before * (0.5 + 0.5 * r());
  return { h: 2 + 6 * r(), hz: r() < 0.5 ? 50 : 60, pm: before * (0.25 + 0.6 * r()), before, during: after * 0.9 * r(), after };
}

describe("equal-area criterion", () => {
  it("gives the angles of an exercise by hand", () => {
    const r = study(BOOK);
    expect(r.start * DEG).toBeCloseTo(28.44, 2);
    expect(r.limit! * DEG).toBeCloseTo(138.19, 2);
    expect(r.critical).toMatchObject({ kind: "time" });
    if (r.critical.kind === "time") expect(Math.cos(r.critical.angle)).toBeCloseTo((r.limit! - r.start + 1.5 * Math.cos(r.limit!) - 0.808 * Math.cos(r.start)) / 0.692, 10);
  });

  it("has the closed form for a fault that stops all power", () => {
    const s = { ...BOOK, during: 0 };
    const { start, critical } = study(s);
    if (critical.kind !== "time") throw new Error("no critical time");
    expect(critical.time).toBeCloseTo(Math.sqrt((4 * s.h * (critical.angle - start)) / (2 * Math.PI * s.hz * s.pm)), 8);
  });

  it("agrees with a simulation just before and just after the critical time, for 150 random machines", () => {
    const seen = { time: 0, always: 0, never: 0 };
    for (let i = 0; i < 150; i++) {
      const s = check(random(`swing ${i}`));
      const { critical } = study(s);
      seen[critical.kind]++;
      if (critical.kind === "time") {
        expect(comesBack(s, critical.time * 0.985 - 5e-4), `${i} before`).toBe(true);
        expect(comesBack(s, critical.time * 1.015 + 5e-4), `${i} after`).toBe(false);
        expect(simulate(s, critical.time - 1e-6).stable).toBe(true);
        expect(simulate(s, critical.time + 1e-6).stable).toBe(false);
      } else if (critical.kind === "always") for (const t of [0.1, 0.5, 1, 3]) expect(comesBack(s, t), `${i} ${t}`).toBe(true);
      else expect(comesBack(s, 0), `${i}`).toBe(false);
    }
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(5);
  });
});

describe("the rotor over time", () => {
  it("swings between angles with equal areas", () => {
    const { samples, peak } = simulate(BOOK, 0.1);
    const at = samples.reduce((a, b) => (Math.abs(b.t - 0.1) < Math.abs(a.t - 0.1) ? b : a));
    const gained = 1 * (at.delta - samples[0].delta) + 0.808 * (Math.cos(at.delta) - Math.cos(samples[0].delta));
    const given = -(peak! - at.delta) - 1.5 * (Math.cos(peak!) - Math.cos(at.delta));
    expect(gained).toBeCloseTo(given, 4);
    expect((inertia(BOOK) * at.speed ** 2) / 2).toBeCloseTo(gained, 6);
  });

  it("follows the method by hand when its steps are small", () => {
    const fine = pointByPoint(BOOK, 0.2, 0.001, 600);
    const { samples } = simulate(BOOK, 0.2);
    for (const t of [0.1, 0.2, 0.4, 0.6]) {
      const near = samples.findIndex((p) => p.t >= t);
      const [a, b] = [samples[near - 1], samples[near]];
      const exact = a.delta + ((b.delta - a.delta) * (t - a.t)) / (b.t - a.t);
      expect(Math.abs(fine[Math.round(t / 0.001)].delta - exact)).toBeLessThan(2e-4);
    }
  });
});

describe("input", () => {
  it("reads products, and refuses what is not a fault", () => {
    expect(readValue("1.2*1.0/0.4")).toBeCloseTo(3);
    expect(readValue("0,5")).toBe(0.5);
    expect(["", "1/0", "2*", "a", "1.2+3"].map(readValue)).toEqual([NaN, NaN, NaN, NaN, NaN]);
    expect(() => check({ ...BOOK, during: 1.6 })).toThrow("smallest");
    expect(() => check({ ...BOOK, pm: 2.2 })).toThrow("cannot carry");
    expect(() => check({ ...BOOK, h: NaN })).toThrow("H must");
  });
});
