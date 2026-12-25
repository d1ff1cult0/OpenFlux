"use client";

import { useId, useState } from "react";
import { CopyValues, useLinkedValues } from "@/components/ShareValues";
import { around, oneMore, parseLimited, parseLoads, parseOffers, prices, type Market, type Prices } from "@/engine/lmp";
import { toNumber } from "@/engine/table";

type Input = Record<"lines" | "units" | "loads" | "percent", string>;
const THREE: Input = { lines: "1 2 0.1\n1 3 0.1 80\n2 3 0.1", units: "1  20  300\n2  40  200", loads: "3  150", percent: "100" };
const ZONES: Input = { lines: "1 2 0.1 200", units: "1  15  400\n1  35  400\n2  30  200\n2  70  400", loads: "1  300\n2  500", percent: "100" };
const PJM: Input = {
  lines: "1 2 0.0281 400\n1 4 0.0304\n1 5 0.0064\n2 3 0.0108\n3 4 0.0297\n4 5 0.0297 240",
  units: "1  14  40\n1  15  170\n3  30  520\n4  40  200\n5  10  600",
  loads: "2  300\n3  300\n4  400",
  percent: "100",
};

const n = (x: number, digits = 2) => (Number(x.toFixed(digits)) === 0 ? 0 : x).toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace("-", "−");
/** Without decimals that say nothing. */
const short = (x: number, digits = 2) => String(Number(x.toFixed(digits))).replace(/^-(?=0$)/, "").replace("-", "−");
const full = (r: Prices, m: Market, k: number) => Math.abs(r.flow[k]) > m.lines[k].limit - 1e-6;

type Solved = { market: Market; r: Prices };
function solve(text: Input): Solved | { error: string } {
  try {
    const percent = toNumber(text.percent);
    if (!(percent >= 0)) throw new Error("The demand must be a percentage of 0 or more.");
    const loads = parseLoads(text.loads).map((l) => ({ ...l, mw: (l.mw * percent) / 100 }));
    const market = { lines: parseLimited(text.lines), offers: parseOffers(text.units), loads };
    return { market, r: prices(market) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

const W = 560;
const TALL = 380;

/** The buses around a circle, coloured by their price, with the flows between them. */
function Map({ market, r, chosen, choose }: Solved & { chosen: number; choose: (bus: number) => void }) {
  const order = around(r.buses, market.lines);
  const count = order.length;
  const small = count > 10;
  const H = count === 2 ? 130 : TALL;
  const radius = small ? 13 : 19;
  // Two buses are beside each other, and three make a triangle that stands on its base.
  const turn = count === 2 ? Math.PI : count % 2 ? -Math.PI / 2 : -Math.PI / 2 - Math.PI / count;
  const spot = (bus: number, aside = 0, above = 0) => {
    const a = turn + (2 * Math.PI * order.indexOf(bus)) / count;
    return { x: W / 2 + (W / 2 - 100 + aside) * Math.cos(a), y: H / 2 + (count === 3 ? 40 : 0) + (H / 2 - 54 + above) * Math.sin(a) };
  };
  const [low, high] = [Math.min(...r.price), Math.max(...r.price)];
  const shade = (p: number) => (high - low < 1e-6 ? 12 : 8 + (62 * (p - low)) / (high - low));
  const seen: Record<string, number> = {};
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="lmp-map" role="group" aria-label="Network with the price at every bus">
      {market.lines.map((l, k) => {
        const pair = `${Math.min(l.from, l.to)} ${Math.max(l.from, l.to)}`;
        const nth = (seen[pair] = (seen[pair] ?? -1) + 1);
        const [a, b] = r.flow[k] < 0 ? [spot(l.to), spot(l.from)] : [spot(l.from), spot(l.to)];
        const [dx, dy] = [b.x - a.x, b.y - a.y];
        const length = Math.hypot(dx, dy) || 1;
        // Lines beside each other are drawn apart.
        const side = nth * 14 * (l.from < l.to === r.flow[k] >= 0 ? 1 : -1);
        const [ox, oy] = [(-dy / length) * side, (dx / length) * side];
        // Away from the middle, where lines of a mesh cross.
        const part = small ? 0.5 : 0.42;
        const mid = { x: a.x + dx * part + ox, y: a.y + dy * part + oy };
        const flows = Math.abs(r.flow[k]) > 0.05;
        const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        const isFull = full(r, market, k);
        const tip = { x: a.x + dx * (part + 0.2) + ox, y: a.y + dy * (part + 0.2) + oy };
        return (
          <g key={k} className={isFull ? "line full" : "line"}>
            <title>{`Line ${r.names[k]}: ${n(Math.abs(r.flow[k]), 1)} MW${Number.isFinite(l.limit) ? ` of ${short(l.limit)} MW` : ", no limit"}`}</title>
            <line x1={a.x + ox} y1={a.y + oy} x2={b.x + ox} y2={b.y + oy} />
            {flows && <path d="M-6,-5 L6,0 L-6,5 Z" transform={`translate(${tip.x.toFixed(1)},${tip.y.toFixed(1)}) rotate(${angle.toFixed(1)})`} />}
            {!small && (
              <text x={mid.x} y={mid.y + 4} textAnchor="middle">
                {`${short(Math.abs(r.flow[k]), 0)} MW${isFull ? ", full" : ""}`}
              </text>
            )}
          </g>
        );
      })}
      {r.buses.map((bus, i) => {
        const at = spot(bus);
        const label = `Bus ${bus}: ${n(r.price[i])} per MWh`;
        return (
          <g
            key={bus}
            className="bus"
            role="button"
            tabIndex={0}
            aria-pressed={bus === chosen}
            aria-label={label}
            onClick={() => choose(bus)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" && e.key !== " ") return;
              e.preventDefault();
              choose(bus);
            }}
          >
            <circle cx={at.x} cy={at.y} r={radius} style={{ fill: `color-mix(in srgb, var(--signal) ${Math.round(shade(r.price[i]))}%, var(--paper))` }} />
            <text x={at.x} y={at.y + 5} textAnchor="middle">
              {bus}
            </text>
          </g>
        );
      })}
      {/* Beside the buttons, whose names have the price already. */}
      <g aria-hidden="true">
        {r.buses.map((bus, i) => {
          const out = small ? spot(bus, 42, 26) : spot(bus, 58, 36);
          return (
            <text key={bus} x={out.x} y={out.y + 5} textAnchor="middle" className="price">
              {n(r.price[i])}
            </text>
          );
        })}
      </g>
    </svg>
  );
}

/** Where one MWh more at a bus comes from, which is what its price means. */
function OneMore({ market, r, bus }: Solved & { bus: number }) {
  const change = oneMore(market, r, bus);
  const price = r.price[r.buses.indexOf(bus)];
  if (!change)
    return (
      <p className="fault-power">
        At exactly this demand a unit or a line is just full, so one MWh more costs something else than one MWh less saves, and any price between the two fits. Move the demand a little to see where the next MWh comes from.
      </p>
    );
  const moves = change.map((mw, i) => ({ mw, i, ...market.offers[i] })).filter((c) => Math.abs(c.mw) > 1e-4);
  const lowers = moves.some((c) => c.mw < 0);
  return (
    <>
      <p>
        One MW more at bus {bus}:{" "}
        {moves.map((c, k) => (
          <span key={c.i}>
            {k > 0 && (k === moves.length - 1 ? " and " : ", ")}
            unit {c.i + 1} makes <b>{short(Math.abs(c.mw), 3)} MW {c.mw < 0 ? "less" : "more"}</b>
          </span>
        ))}
        .
      </p>
      <p className="lmp-sum">
        {moves.map((c, k) => `${k === 0 ? (c.mw < 0 ? "−" : "") : c.mw < 0 ? " − " : " + "}${short(Math.abs(c.mw), 3)} × ${short(c.price)}`).join("")} = <b>{n(price)} per MWh</b>
      </p>
      {lowers && <p className="fault-power">The unit that makes less does so to keep the full line at its limit. That is why this price is not the cost of any one unit.</p>}
    </>
  );
}

export function LmpTool() {
  const id = useId();
  const [text, set] = useLinkedValues("prices", THREE);
  const [bus, setBus] = useState(3);
  const s = solve(text);
  const ok = "r" in s ? s : null;
  const chosen = ok ? (ok.r.buses.includes(bus) ? bus : ok.r.buses[ok.r.buses.length - 1]) : bus;
  const start = (it: Input, at: number) => {
    set(it);
    setBus(at);
  };
  const percent = toNumber(text.percent);
  const extra = ok ? ok.r.cost - ok.r.unlimited : 0;
  const rent = ok ? ok.r.paid - ok.r.received : 0;
  const money = (x: number) => n(x, 0);
  return (
    <div className="ybus steps faults lmp">
      <div className="ybus-in lmp-in">
        <div>
          <label htmlFor={`${id}lines`}>Lines</label>
          <p id={`${id}lineshelp`}>From, to, x, limit in MW if any.</p>
          <textarea id={`${id}lines`} className="mono" rows={6} spellCheck={false} value={text.lines} onChange={(e) => set({ lines: e.target.value })} aria-describedby={`${id}lineshelp`} />
        </div>
        <div>
          <label htmlFor={`${id}units`}>Units</label>
          <p id={`${id}unitshelp`}>Bus, cost per MWh, largest MW.</p>
          <textarea id={`${id}units`} className="mono" rows={6} spellCheck={false} value={text.units} onChange={(e) => set({ units: e.target.value })} aria-describedby={`${id}unitshelp`} />
        </div>
        <div>
          <label htmlFor={`${id}loads`}>Loads</label>
          <p id={`${id}loadshelp`}>Bus and demand in MW.</p>
          <textarea id={`${id}loads`} className="mono" rows={6} spellCheck={false} value={text.loads} onChange={(e) => set({ loads: e.target.value })} aria-describedby={`${id}loadshelp`} />
        </div>
        <div className="lmp-wide">
          <label htmlFor={`${id}percent`}>Demand, % of the loads</label>
          <div className="dispatch-demand">
            <input id={`${id}percent`} type="text" inputMode="decimal" value={text.percent} onChange={(e) => set({ percent: e.target.value })} />
            <input type="range" aria-label="Demand" min={0} max={200} step={1} value={percent >= 0 ? Math.min(200, percent) : 100} onChange={(e) => set({ percent: e.target.value })} />
          </div>
          <div className="ybus-actions">
            <button type="button" onClick={() => start(THREE, 3)}>
              Three buses
            </button>
            <button type="button" onClick={() => start(ZONES, 2)}>
              Two zones
            </button>
            <button type="button" onClick={() => start(PJM, 4)}>
              5-bus PJM system
            </button>
          </div>
        </div>
      </div>

      {!ok ? (
        <p className="notice bad" role="alert">
          {"error" in s && s.error}
        </p>
      ) : (
        <>
          <div className="ybus-head">
            <h2>{rent > 0.005 ? `Prices from ${n(Math.min(...ok.r.price))} to ${n(Math.max(...ok.r.price))} per MWh` : `One price: ${n(ok.r.price[0])} per MWh`}</h2>
            <CopyValues name="prices" values={text} />
          </div>
          <div className="lmp-main">
            <figure>
              <Map {...ok} chosen={chosen} choose={setBus} />
              <figcaption>The price per MWh is beside each bus, and a darker bus is a dearer one. Choose a bus to see where its next MWh comes from.</figcaption>
            </figure>
            <section aria-live="polite">
              <h3>
                The price at bus {chosen}: {n(ok.r.price[ok.r.buses.indexOf(chosen)])}
              </h3>
              <OneMore {...ok} bus={chosen} />
              <h3>Who pays, and who gets it</h3>
              <dl className="lmp-money">
                <div>
                  <dt>The loads pay</dt>
                  <dd>{money(ok.r.paid)}</dd>
                </div>
                <div>
                  <dt>The units receive</dt>
                  <dd>{money(ok.r.received)}</dd>
                </div>
                <div>
                  <dt>Congestion rent, the rest</dt>
                  <dd>{money(rent)}</dd>
                </div>
                <div>
                  <dt>The units cost</dt>
                  <dd>{money(ok.r.cost)}</dd>
                </div>
                <div>
                  <dt>More than without line limits</dt>
                  <dd>{money(extra)}</dd>
                </div>
              </dl>
              <p className="fault-power">All per hour.</p>
            </section>
          </div>
          <div className="lmp-tables">
            <section>
              <h3>Units</h3>
              <div className="ybus-scroll" tabIndex={0} role="region" aria-label="Units">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Unit</th>
                      <th scope="col">Bus</th>
                      <th scope="col">Output, MW</th>
                      <th scope="col">Cost</th>
                      <th scope="col">Price</th>
                      <th scope="col">Profit per hour</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ok.market.offers.map((o, i) => {
                      const p = ok.r.price[ok.r.buses.indexOf(o.bus)];
                      return (
                        <tr key={i}>
                          <th scope="row">{i + 1}</th>
                          <td>{o.bus}</td>
                          <td>{n(ok.r.output[i], 1)}</td>
                          <td>{n(o.price)}</td>
                          <td>{n(p)}</td>
                          <td>{n((p - o.price) * ok.r.output[i], 0)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
            <section>
              <h3>Lines</h3>
              <div className="ybus-scroll" tabIndex={0} role="region" aria-label="Lines">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Line</th>
                      <th scope="col">Flow, MW</th>
                      <th scope="col">Limit, MW</th>
                      <th scope="col">Worth of 1 MW more limit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ok.market.lines.map((l, k) => (
                      <tr key={k} className={full(ok.r, ok.market, k) ? "chosen" : undefined}>
                        <th scope="row">{ok.r.names[k]}</th>
                        <td>{n(ok.r.flow[k], 1)}</td>
                        <td>{Number.isFinite(l.limit) ? short(l.limit) : "–"}</td>
                        <td>{n(ok.r.shadow[k])}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
