import type { ReactNode } from "react";
import { canShare, isUnbalanced, setPoints } from "@/engine/dispatch";
import type { NetworkDoc } from "@/engine/types";
import { fmt } from "./DataTable";

/** Says that the set points do not cover the load, with `children` as the way out. */
export function DispatchNotice({ net, children }: { net: NetworkDoc | null; children: ReactNode }) {
  if (!net) return null;
  const p = setPoints(net);
  if (!isUnbalanced(p) || !canShare(net)) return null;
  return (
    <div className="notice warn" style={{ marginTop: 6 }}>
      <p style={{ margin: "0 0 6px" }}>
        The generators are set to {fmt(p.generation, 0)} MW and the load is {fmt(p.load, 0)} MW. The slack bus has to make up the difference on its own, which can overload lines or leave the
        power flow without a solution.
      </p>
      {children}
    </div>
  );
}
