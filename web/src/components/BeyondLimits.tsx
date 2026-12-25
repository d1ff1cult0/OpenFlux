import { beyondLimits, movedSlack, type Beyond } from "@/engine/beyond";
import type { NetworkDoc, PowerFlowResult } from "@/engine/types";
import { Caution } from "./Caution";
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
  const one = reactive.length === 1;
  return (
    <>
      {moved !== null && (
        <Caution title={`Bus ${moved} is now the slack bus`}>The generators at the slack bus reached a reactive limit and no longer hold its voltage. Bus {moved} has taken over as the slack bus.</Caution>
      )}
      {active.length > 0 && <Caution title="Slack bus outside its MW limits">The slack bus has to produce more or less than its generators can: {list(active, "MW")}.</Caution>}
      {reactive.length > 0 && onEnforce && (
        <Caution title={`${reactive.length} ${one ? "generator" : "generators"} outside Q limits`} action={<button onClick={onEnforce}>Enforce the limits</button>}>
          {one ? "A generator is" : `${reactive.length} generators are`} beyond {one ? "its" : "their"} reactive limits: {list(reactive, "MVAr")}. {one ? "It cannot hold its voltage" : "They cannot hold their voltages"} like that.
        </Caution>
      )}
    </>
  );
}
