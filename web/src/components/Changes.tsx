import { fmt } from "@/components/format";
import type { Selection } from "@/components/networkDrawing";
import { biggestChanges } from "@/engine/changes";
import type { PowerFlowResult } from "@/engine/types";

/** What an edit did to the network: the baseline against the result shown. */
export function Changes({ before, now, onSelect, onBaseline }: { before: PowerFlowResult; now: PowerFlowResult; onSelect: (s: Selection) => void; /** Compares with the result of now from here on. */ onBaseline: () => void }) {
  const { branches, buses, overloads, losses } = biggestChanges(before, now);
  return (
    <section>
      <h3>Compared with the baseline</h3>
      <table className="data changes">
        <thead>
          <tr>
            <th scope="col">Largest changes</th>
            <th scope="col" className="r">Before</th>
            <th scope="col" className="r">Now</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Overloaded branches</th>
            <td className="r">{overloads[0]}</td>
            <td className={overloads[1] > overloads[0] ? "r bad" : "r"}>{overloads[1]}</td>
          </tr>
          <tr>
            <th scope="row">Losses, MW</th>
            <td className="r">{fmt(losses[0], 1)}</td>
            <td className="r">{fmt(losses[1], 1)}</td>
          </tr>
          {branches.map((b) => (
            <tr key={`b${b.index}`}>
              <th scope="row">
                <button className="ghost" onClick={() => onSelect({ type: "branch", index: b.index - 1 })}>
                  Loading {b.from}–{b.to}, %
                </button>
              </th>
              <td className="r">{b.before === null ? "out" : fmt(b.before, 0)}</td>
              <td className={(b.now ?? 0) > 100 ? "r bad" : "r"}>{b.now === null ? "out" : fmt(b.now, 0)}</td>
            </tr>
          ))}
          {buses.map((b) => (
            <tr key={`v${b.id}`}>
              <th scope="row">
                <button className="ghost" onClick={() => onSelect({ type: "bus", id: b.id })}>
                  Voltage at bus {b.id}, pu
                </button>
              </th>
              <td className="r">{b.before.toFixed(3)}</td>
              <td className="r">{b.now.toFixed(3)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p style={{ margin: "8px 0 0" }}>
        <button onClick={onBaseline} title="Compare with the result as it is now from here on">Set baseline</button>
      </p>
    </section>
  );
}
