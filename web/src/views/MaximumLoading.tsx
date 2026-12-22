"use client";

import { useMemo, useState } from "react";
import { Chart } from "@/components/Chart";
import { DataTable, fmt } from "@/components/DataTable";
import { Figure, Placeholder } from "@/components/Figure";
import { firstVoltageViolation, rankBuses, violatedAtBase, type CurveBus } from "@/engine/pvcurve";
import { busNames } from "@/engine/names";
import type { ContinuationResult, NetworkDoc } from "@/engine/types";

/** Buses drawn in the PV curve; the table lists all of them. */
const DRAWN = 6;

const pu = (v: number | string | null) => (v === null ? "–" : (v as number).toFixed(4));

/** Result of the "Maximum loading" experiment: PV curve, margins and bus ranking. */
export function MaximumLoading({ net, result }: { net: NetworkDoc | null; result: ContinuationResult | null }) {
  const ranked = useMemo(() => (result ? rankBuses(result) : []), [result]);
  const names = useMemo(() => busNames(net), [net]);
  const violation = useMemo(() => (net && result ? firstVoltageViolation(net, result) : null), [net, result]);
  const outside = useMemo(() => (net && result ? violatedAtBase(net, result) : 0), [net, result]);
  /** A bus of the table that is drawn too. */
  const [chosen, setChosen] = useState<number | null>(null);
  const s = result?.summary;

  const option = useMemo(() => {
    const curve = result?.curve;
    if (!curve?.length || !s) return null;
    const mark = (x: number, label: string, color: string, position: string) => ({ xAxis: x, lineStyle: { color, type: "dashed" }, label: { formatter: label, color, fontSize: 10, position } });
    return {
      grid: { left: 60, right: 24, top: 52, bottom: 40 },
      legend: { top: 0, left: 0 },
      tooltip: { trigger: "axis", valueFormatter: (v: number) => v.toFixed(4) },
      xAxis: { type: "value", name: "total load (MW)", nameLocation: "middle", nameGap: 26, scale: true, axisLabel: { formatter: (v: number) => fmt(v, 0) } },
      yAxis: { type: "value", name: "voltage (pu)", scale: true, nameLocation: "middle", nameGap: 44 },
      series: ranked.filter((b, i) => i < DRAWN || b.id === chosen).map((b, i) => ({
        name: `bus ${b.id}`,
        type: "line",
        symbol: "circle",
        symbolSize: b.id === chosen ? 6 : 4,
        ...(b.id === chosen && { color: "#15202b", lineStyle: { width: 3 }, z: 5 }),
        data: curve.map((p) => [p.load_mw, p.vm_pu[b.index]]),
        markLine:
          i === 0
            ? {
                symbol: "none",
                silent: true,
                data: [mark(s.max_load_mw, "maximum", "#b3261e", "insideEndTop"), ...(violation ? [mark(violation.loadMw, "voltage limit", "#5b6772", "insideStartTop")] : [])],
              }
            : undefined,
      })),
    };
  }, [result, ranked, s, violation, chosen]);

  return (
    <div className="grid cols-main-side" style={{ gridTemplateColumns: "minmax(0,1.3fr) minmax(0,1fr)" }}>
      <Figure
        title="Maximum loading: PV curve"
        sub={`the ${DRAWN} buses whose voltage falls fastest at the limit${chosen === null ? "" : `, and bus ${chosen}`}`}
        foot={
          <span>
            A continuation power flow follows the solution up to the nose of the curve, the largest load for which the AC power-flow equations have a solution in this direction of growth. Generator reactive limits are not enforced along
            the curve, so the true limit is usually lower; branch ratings are not considered. The voltage-limit reading is interpolated between curve points.
          </span>
        }
      >
        {s && (
          <div className="readings">
            <div className="reading"><span className="k">Maximum load</span><span className="v">{fmt(s.max_load_mw, 0)}<small>MW, {(1 + s.lambda_max).toFixed(3)}× base</small></span></div>
            <div className="reading"><span className="k">Margin</span><span className="v">{fmt(s.margin_mw, 0)}<small>MW</small></span></div>
            <div className="reading"><span className="k">Critical bus</span><span className="v">{s.critical_bus ?? "–"}</span></div>
            <div className="reading">
              <span className="k">First new voltage violation</span>
              <span className="v">{violation ? fmt(violation.loadMw, 0) : "none"}<small>{violation ? `MW at bus ${violation.bus}` : ""}{outside ? ` (${outside} outside limits at base)` : ""}</small></span>
            </div>
          </div>
        )}
        {option ? <Chart option={option} height={400} ariaLabel="Voltage of the weakest buses versus total load, up to the maximum loading" /> : <Placeholder>Choose a network and run the experiment to trace the curve.</Placeholder>}
      </Figure>
      <Figure title="Bus voltages at the limit" sub="buses without a voltage set point; select one to draw its curve">
        {result?.buses ? (
          <DataTable<CurveBus>
            rows={ranked}
            rowKey={(b) => String(b.id)}
            initialSort={{ key: "d", dir: "asc" }}
            filterPlaceholder="Filter"
            selectedKey={chosen === null ? null : String(chosen)}
            onRowClick={(b) => setChosen(b.id === chosen ? null : b.id)}
            rowLabel={(b) => `Draw bus ${b.id}`}
            maxHeight={480}
            columns={[
              { key: "id", label: "Bus", align: "r", value: (b) => b.id },
              ...(names.size ? [{ key: "name", label: "Name", value: (b: CurveBus) => names.get(b.id) ?? null }] : []),
              { key: "b", label: "V base", align: "r", value: (b) => b.vmBase, format: pu, title: "voltage at the base loading (pu)" },
              { key: "n", label: "V at limit", align: "r", value: (b) => b.vmNose, format: pu, title: "voltage at the maximum loading (pu)" },
              { key: "c", label: "Change", align: "r", value: (b) => b.vmNose - b.vmBase, format: pu },
              { key: "d", label: "Direction", align: "r", value: (b) => b.dvm, format: (v) => (v as number).toFixed(3), title: "rate of change at the nose relative to the critical bus (-1)" },
            ]}
          />
        ) : (
          <Placeholder>No results yet</Placeholder>
        )}
      </Figure>
    </div>
  );
}
