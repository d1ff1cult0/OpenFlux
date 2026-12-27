"use client";

import { useId, useState, type FormEvent } from "react";
import { download } from "@/engine/client";
import type { Kind } from "@/learn/practice";

const MOST = 200;

/** Chooses kinds of practice problems and saves them as a question bank for Moodle. */
export function MoodleMaker({ subjects }: { subjects: { title: string; kinds: { id: Kind; title: string }[] }[] }) {
  const every = subjects.flatMap((s) => s.kinds.map((k) => k.id));
  const id = useId();
  const [chosen, setChosen] = useState<readonly Kind[]>(["per-unit", "newton-raphson"]);
  const [count, setCount] = useState("30");
  const [start, setStart] = useState("1");
  const [note, setNote] = useState("");
  const toggle = (kind: Kind) => {
    setNote("");
    setChosen((c) => (c.includes(kind) ? c.filter((k) => k !== kind) : [...c, kind]));
  };
  const all = chosen.length === every.length;
  const make = async (e: FormEvent) => {
    e.preventDefault();
    const { moodleXml } = await import("@/learn/moodle");
    download("openflux-moodle.xml", moodleXml(chosen, Number(count), Number(start)), "application/xml");
    setNote(`Saved ${(chosen.length * Number(count)).toLocaleString("en")} questions as openflux-moodle.xml.`);
  };
  return (
    <form className="teach-tool moodle-maker" onSubmit={make}>
      <fieldset>
        <legend>Kinds of problems</legend>
        {subjects.map((s) => {
          const own = s.kinds.map((k) => k.id);
          const picked = own.filter((k) => chosen.includes(k)).length;
          return (
            <div key={s.title} role="group" aria-label={s.title}>
              <label className="moodle-subject">
                <input
                  type="checkbox"
                  checked={picked === own.length}
                  ref={(box) => {
                    if (box) box.indeterminate = picked > 0 && picked < own.length;
                  }}
                  onChange={() => {
                    setNote("");
                    setChosen((c) => [...c.filter((k) => !own.includes(k)), ...(picked === own.length ? [] : own)]);
                  }}
                />{" "}
                {s.title}
              </label>
              {s.kinds.map((k) => (
                <label key={k.id}>
                  <input type="checkbox" checked={chosen.includes(k.id)} onChange={() => toggle(k.id)} /> {k.title}
                </label>
              ))}
            </div>
          );
        })}
      </fieldset>
      <div className="play-controls">
        <button type="button" onClick={() => (setNote(""), setChosen(all ? [] : every))}>
          {all ? "Select none" : "Select all"}
        </button>
        <div className="tool-group">
          <label htmlFor={`${id}count`}>Variants of each</label>
          <input id={`${id}count`} type="number" min={1} max={MOST} step={1} required value={count} onChange={(e) => (setNote(""), setCount(e.target.value))} />
        </div>
        <div className="tool-group">
          <label htmlFor={`${id}start`}>First set</label>
          <input id={`${id}start`} type="number" min={1} max={9999} step={1} required value={start} onChange={(e) => (setNote(""), setStart(e.target.value))} />
        </div>
        <button type="submit" className="primary" disabled={!chosen.length}>
          Download for Moodle
        </button>
        <span role="status">{note}</span>
      </div>
    </form>
  );
}
