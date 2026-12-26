import { useId } from "react";

export function Slider({ label, value, min, max, step, unit, onChange }: { label: string; value: number; min: number; max: number; step: number; unit: string; onChange: (v: number) => void }) {
  const id = useId();
  const text = `${value.toFixed(step < 1 ? 2 : 0)}${unit}`;
  return (
    <div className="tp-slider">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="range" min={min} max={max} step={step} value={value} aria-valuetext={text} onChange={(e) => onChange(Number(e.target.value))} />
      <output htmlFor={id}>{text}</output>
    </div>
  );
}
