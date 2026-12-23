import type { LineForm } from "@/engine/ybus";

/** Books give line data in more than one form. */
export function LineOptions({ form, change }: { form: LineForm; change: (form: LineForm) => void }) {
  return (
    <fieldset className="line-options">
      <legend className="sr-only">Form of the line data</legend>
      <label>
        <input type="checkbox" checked={form.half ?? false} onChange={(e) => change({ ...form, half: e.target.checked })} /> b is the charging at each end (½B), not of the whole line
      </label>
      <label>
        <input type="checkbox" checked={form.admittance ?? false} onChange={(e) => change({ ...form, admittance: e.target.checked })} /> Admittances: the real and imaginary part of y instead of r and x
      </label>
    </fieldset>
  );
}
