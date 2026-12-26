import { useId, useState } from "react";

/**
 * A number in a lesson figure. The text is kept as typed, because a cleared field or a lone minus sign is on its way
 * to a number: the figure keeps the last number until there is a new one.
 */
export function NumberField({ label, unit, value, step = "any", onChange }: { label: string; unit: string; value: number; step?: number | "any"; onChange: (v: number) => void }) {
  const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <div className="num-field">
      <label htmlFor={id}>{label}</label>
      <span>
        <input
          id={id}
          type="number"
          step={step}
          value={typed ?? value}
          onChange={(e) => {
            setTyped(e.target.value);
            if (e.target.value !== "") onChange(Number(e.target.value));
          }}
          onBlur={() => setTyped(null)}
        />
        <span className="unit">{unit}</span>
      </span>
    </div>
  );
}
