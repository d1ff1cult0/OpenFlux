"use client";

import { useEffect, useState } from "react";
import { diagnose } from "@/engine/client";
import type { Diagnosis, Finding, PowerFlowRequest } from "@/engine/types";

export type Remedies = Record<NonNullable<Finding["remedy"]>, (found: Diagnosis) => void>;

const REMEDY: Record<keyof Remedies, string> = {
  start: "Start from this solution",
  balance: "Balance generation",
  ignore_reactive_limits: "Turn Q limits off",
};

/** Why the power flow of `request` has no solution: shown while that is so. It says nothing if no reason is found. */
export function DiagnosisNotice({ request, remedies, onShow }: { request: PowerFlowRequest; remedies: Remedies; onShow: (at: { bus: number } | { branch: number }) => void }) {
  const [done, setDone] = useState<{ request: PowerFlowRequest; found: Diagnosis | null } | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    diagnose(request, stop.signal)
      .catch(() => null)
      .then((found) => !stop.signal.aborted && setDone({ request, found }));
    return () => stop.abort();
  }, [request]);

  const found = done?.request === request ? done.found : null;
  if (done?.request !== request) return <p className="diagnosis-busy" role="status">Looking for the reason…</p>;
  if (!found?.findings?.length) return null;
  return (
    <section className="diagnosis" aria-label="Why it does not converge" aria-live="polite">
      <h2>Why it does not converge</h2>
      <ul>
        {found.findings.map((f, i, all) => (
          <li key={f.code}>
            {f.certainty === "suspected" && <b>Suspicion. </b>}
            {f.message}
            <Actions f={f} at={all.findIndex((g) => target(g) === target(f)) === i ? target(f) : null} act={() => f.remedy && remedies[f.remedy](found)} onShow={onShow} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What to look at in the network: `bus 4`, or null if it is about too many branches. */
function target(f: Finding): string | null {
  if (f.buses.length) return `bus ${f.buses[0]}`;
  return f.branches.length && f.branches.length <= 8 ? `branch ${f.branches[0]}` : null;
}

function Actions({ f, at, act, onShow }: { f: Finding; at: string | null; act: () => void; onShow: (at: { bus: number } | { branch: number }) => void }) {
  if (!f.remedy && !at) return null;
  return (
    <span className="diagnosis-actions">
      {f.remedy && <button onClick={act}>{REMEDY[f.remedy]}</button>}
      {at && <button onClick={() => onShow(f.buses.length ? { bus: f.buses[0] } : { branch: f.branches[0] })}>Show {at}</button>}
    </span>
  );
}
