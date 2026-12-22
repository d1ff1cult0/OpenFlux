import { beyondLimits, movedSlack, type Beyond } from "@/engine/beyond";
import type { NetworkDoc, PowerFlowResult } from "@/engine/types";
import { fmt } from "./format";

/** Generators named; the Buses of the inspector have the others. */
const NAMED = 3;

const list = (found: Beyond[], unit: string) =>
  found
    .slice(0, NAMED)
    .map((b) => `${fmt(b.output, 1)} ${unit} at bus ${b.bus} (limit ${fmt(b.limit, 1)})`)
    .join(", ") + (found.length > NAMED ? `, and ${found.length - NAMED} more` : "");

/** Says that generators would have to do more than they can. `onEnforce` solves again with their reactive limits. */
export function BeyondLimits({ net, result, onEnforce }: { net: NetworkDoc | null; result: PowerFlowResult | null; onEnforce?: () => void }) {
  if (!net || result?.status !== "converged") return null;
  const { active, reactive } = beyondLimits(net, result);
  const moved = movedSlack(net, result);
  if (!active.length && moved === null && !(reactive.length && onEnforce)) return null;
  return (
    <div className="notice warn" style={{ marginTop: 6 }}>
      {moved !== null && (
        <p style={{ margin: active.length ? "0 0 6px" : 0 }}>
          The generators at the slack bus reached a reactive limit and no longer hold its voltage. Bus {moved} has taken over as the slack bus.
        </p>
      )}
      {active.length > 0 && <p style={{ margin: 0 }}>The slack bus has to produce more or less than its generators can: {list(active, "MW")}.</p>}
      {reactive.length > 0 && onEnforce && (
        <p style={{ margin: active.length ? "6px 0 0" : 0 }}>
          {reactive.length === 1 ? "A generator is" : `${reactive.length} generators are`} beyond {reactive.length === 1 ? "its" : "their"} reactive limits: {list(reactive, "MVAr")}. {reactive.length === 1 ? "It cannot hold its voltage" : "They cannot hold their voltages"} like that.{" "}
          <button onClick={onEnforce}>Enforce the limits</button>
        </p>
      )}
    </div>
  );
}
