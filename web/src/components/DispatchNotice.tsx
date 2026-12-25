import type { ReactNode } from "react";
import { canShare, isUnbalanced, setPoints } from "@/engine/dispatch";
import type { NetworkDoc } from "@/engine/types";
import { Caution } from "./Caution";
import { fmt } from "./DataTable";

/** Says that the set points do not cover the load, with `children` as the way out. `open` explains it without a click. */
export function DispatchNotice({ net, open, children }: { net: NetworkDoc | null; open?: boolean; children: ReactNode }) {
  if (!net) return null;
  const p = setPoints(net);
  if (!isUnbalanced(p) || !canShare(net)) return null;
  return (
    <Caution title={`Generation ${fmt(p.generation, 0)} MW, load ${fmt(p.load, 0)} MW`} action={children} open={open}>
      The generators are set to {fmt(p.generation, 0)} MW and the load is {fmt(p.load, 0)} MW. The slack bus has to make up the difference, which can overload lines.
    </Caution>
  );
}
