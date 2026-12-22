import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { NetworkDoc } from "@/engine/types";
import { A, abs, argDeg, c, changeBase, iBaseKA, injections, phases, polar, pvNose, pvVoltages, referImpedance, sequence, ybus, zBase } from "./physics";

const close = (a: number, b: number, tol = 1e-9) => expect(Math.abs(a - b)).toBeLessThan(tol);

describe("per-unit bases", () => {
  it("computes base impedance and current from kV and MVA", () => {
    close(zBase(150, 100), 225);
    close(iBaseKA(150, 100), 100 / (Math.sqrt(3) * 150));
    close(iBaseKA(400, 1000) * 1000, 1443.3756729740644);
  });

  it("gives the same per-unit impedance on both sides of a transformer", () => {
    const zHv = 9; // ohm on the 150 kV side
    const zLv = referImpedance(zHv, 150, 36);
    close(zLv, 9 * (36 / 150) ** 2);
    close(zHv / zBase(150, 100), zLv / zBase(36, 100));
  });

  it("changes base by the power ratio and the squared voltage ratio", () => {
    // 0.1 pu on 50 MVA is 0.2 pu on 100 MVA at the same voltage.
    close(changeBase(0.1, 50, 150, 100, 150), 0.2);
    close(changeBase(0.1, 100, 150, 100, 300), 0.025);
  });
});

describe("PV curve", () => {
  const lagging = Math.tan(Math.acos(0.95));
  it("has the nose that the engine's continuation power flow finds", () => {
    // openflux.maximum_loading on the same two-bus network with loads that grow alone.
    for (const [tan, p, v] of [[0, 5, 0.7071067811865479], [lagging, 3.619737368842526, 0.6172722140141746], [-lagging, 6.906578420631158, 0.8526477905930914]]) {
      close(pvNose(0.1, tan).p, p);
      close(pvNose(0.1, tan).v, v);
    }
  });
  it("gives two voltages that both satisfy the power balance, and none beyond the nose", () => {
    const [p, x] = [3, 0.1];
    for (const v of pvVoltages(p, x, lagging)!) {
      const angle = Math.asin((p * x) / v);
      // The low solution can have an angle above 90 degrees, with a negative cosine.
      const q = [Math.cos(angle), -Math.cos(angle)].map((cos) => (v * cos - v * v) / x);
      expect(Math.min(...q.map((y) => Math.abs(y - p * lagging)))).toBeLessThan(1e-9);
    }
    const nose = pvNose(x, lagging).p;
    expect(pvVoltages(nose * (1 - 1e-9), x, lagging)).not.toBeNull();
    expect(pvVoltages(nose * (1 + 1e-9), x, lagging)).toBeNull();
  });
});

describe("symmetrical components", () => {
  it("a balanced positive-sequence set has only a positive-sequence component", () => {
    const s = sequence(polar(1, 0), polar(1, -120), polar(1, 120));
    close(abs(s.pos), 1);
    close(argDeg(s.pos), 0);
    close(abs(s.zero), 0, 1e-12);
    close(abs(s.neg), 0, 1e-12);
  });

  it("a reversed (acb) set is pure negative sequence", () => {
    const s = sequence(polar(1, 0), polar(1, 120), polar(1, -120));
    close(abs(s.neg), 1);
    close(abs(s.pos), 0, 1e-12);
  });

  it("three equal phasors are pure zero sequence", () => {
    const s = sequence(c(0.5), c(0.5), c(0.5));
    close(abs(s.zero), 0.5);
    close(abs(s.pos), 0, 1e-12);
  });

  it("inverts exactly and a^3 = 1", () => {
    const va = polar(1, 10);
    const vb = polar(0.7, -100);
    const vc = polar(1.2, 135);
    const s = sequence(va, vb, vc);
    const p = phases(s.zero, s.pos, s.neg);
    for (const [x, y] of [
      [p.a, va],
      [p.b, vb],
      [p.c, vc],
    ]) {
      close(x.re, y.re, 1e-12);
      close(x.im, y.im, 1e-12);
    }
    const a3 = [A, A, A].reduce((acc, x) => c(acc.re * x.re - acc.im * x.im, acc.re * x.im + acc.im * x.re), c(1));
    close(a3.re, 1, 1e-12);
    close(a3.im, 0, 1e-12);
  });
});

describe("bus admittance matrix", () => {
  const net = JSON.parse(fs.readFileSync(path.join(__dirname, "../../public/cases/of_3bus_xfmr.json"), "utf8")) as NetworkDoc;

  it("matches the engine: injections from Y and the engine's voltages equal the engine's injections", () => {
    // Converged solution of of_3bus_xfmr from `openflux solve ... --format json` (engine output, 2026-12-09).
    const vm = [1.02, 1.01, 1.0069782087954364];
    const va = [0, 0.45904189913473686, -1.8325151844861622];
    const p = [82.8857229589557, 40.00000000008139, -120.00000000003892];
    const q = [57.674730325448586, -29.2698589893902, -39.9999999993314];
    const s = injections(ybus(net), vm, va);
    s.forEach((si, i) => {
      close(si.re * net.base_mva, p[i], 1e-6);
      close(si.im * net.base_mva, q[i], 1e-6);
    });
  });

  it("is symmetric without phase shifters and has zero row sums without shunts or charging", () => {
    const plain: NetworkDoc = {
      ...net,
      branches: net.branches.map((b) => ({ ...b, tap_ratio: 1, phase_shift_deg: 0, b_pu: 0 })),
      shunts: [],
    };
    const { y } = ybus(plain);
    for (let i = 0; i < 3; i++) {
      for (let k = 0; k < 3; k++) {
        close(y[i][k].re, y[k][i].re, 1e-12);
        close(y[i][k].im, y[k][i].im, 1e-12);
      }
      const sum = y[i].reduce((a, x) => c(a.re + x.re, a.im + x.im), c(0));
      close(abs(sum), 0, 1e-12);
    }
  });

  it("ignores branches out of service", () => {
    const off = { ...net, branches: net.branches.map((b, i) => (i === 0 ? { ...b, in_service: false } : b)) };
    expect(abs(ybus(off).y[0][1])).toBe(0);
  });
});
