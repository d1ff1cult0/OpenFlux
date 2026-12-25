"use client";

import { useId, useState, type FormEvent } from "react";
import { judge, type Ask, type Verdict } from "./practice";

/** Fields for the answers of a practice problem, judged one by one. */
export function Answers({ ask }: { ask: Pick<Ask, "label" | "unit" | "value" | "tolerance" | "traps">[] }) {
  const [verdicts, setVerdicts] = useState<(Verdict | null)[]>(ask.map(() => null));
  const id = useId();
  const check = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    setVerdicts(ask.map((a, i) => (fields.get(String(i)) ? judge(Number(fields.get(String(i))), a) : null)));
  };
  const done = verdicts.every((v) => v?.right);
  return (
    <form className="answers" onSubmit={check} noValidate>
      {ask.map((a, i) => {
        const v = verdicts[i];
        return (
          <div key={a.label} className={`answer ${v ? (v.right ? "right" : "wrong") : ""}`}>
            <label htmlFor={`${id}-${i}`}>{a.label}</label>
            <span className="answer-field">
              <input
                id={`${id}-${i}`}
                name={String(i)}
                type="number"
                step="any"
                autoComplete="off"
                aria-invalid={v ? !v.right : undefined}
                aria-describedby={`${id}-${i}-unit ${id}-${i}-verdict`}
                onChange={() => setVerdicts((all) => all.map((x, k) => (k === i ? null : x)))}
              />
              <span id={`${id}-${i}-unit`}>{a.unit}</span>
            </span>
            <span id={`${id}-${i}-verdict`} className="answer-verdict">
              {v && (v.right ? "Right" : `Not right. ${v.hint ?? ""}`)}
            </span>
          </div>
        );
      })}
      <p className="answer-actions">
        <button type="submit" className="btn">
          Check
        </button>
        <span role="status">{done ? "All right." : verdicts.some(Boolean) ? `${verdicts.filter((v) => v?.right).length} of ${ask.length} right.` : ""}</span>
      </p>
    </form>
  );
}
