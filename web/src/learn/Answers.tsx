"use client";

import { useId, useState, type FormEvent } from "react";
import { judge, type Ask, type Verdict } from "./practice";

/** Fields for the answers of a practice problem, judged one by one. */
export function Answers({ ask }: { ask: Pick<Ask, "label" | "unit" | "value" | "tolerance" | "traps">[] }) {
  const [verdicts, setVerdicts] = useState<(Verdict | null)[]>(ask.map(() => null));
  const [blank, setBlank] = useState(false);
  const id = useId();
  const check = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const next = ask.map((a, i): Verdict | null => {
      const field = form.elements.namedItem(String(i)) as HTMLInputElement;
      // The value of what is no number, such as a lone minus sign, is empty.
      if (field.validity.badInput) return { right: false, hint: "This is not a number." };
      return field.value ? judge(Number(field.value), a) : null;
    });
    setVerdicts(next);
    setBlank(!next.some(Boolean));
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
                onChange={() => {
                  setBlank(false);
                  setVerdicts((all) => all.map((x, k) => (k === i ? null : x)));
                }}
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
        <span role="status">{done ? "All right." : verdicts.some(Boolean) ? `${verdicts.filter((v) => v?.right).length} of ${ask.length} right.` : blank ? "Fill in an answer first." : ""}</span>
      </p>
    </form>
  );
}
