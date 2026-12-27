"use client";

import { useEffect, useEffectEvent, useState } from "react";

/** The fields of a calculator in the part of the address after "#", which browsers do not send to the server. */
export function useLinkedValues<T extends Record<string, string>>(name: string, start: T): [T, (part: Partial<T>) => void] {
  const [values, setValues] = useState(start);
  const read = useEffectEvent(() => {
    const hash = `#${name}=`;
    if (!window.location.hash.startsWith(hash)) return;
    const given = new URLSearchParams(window.location.hash.slice(hash.length));
    setValues(Object.fromEntries(Object.entries(start).map(([k, v]) => [k, given.get(k) ?? v])) as T);
  });
  useEffect(() => {
    const changed = () => read();
    // After the first paint, which the server made without the address.
    const first = setTimeout(changed);
    window.addEventListener("hashchange", changed);
    return () => {
      clearTimeout(first);
      window.removeEventListener("hashchange", changed);
    };
  }, []);
  return [values, (part) => setValues((now) => ({ ...now, ...part }))];
}

/** The address of the page, also when it is the calculator alone inside somebody else's page. */
export const ownPage = () => window.location.pathname.replace(/^\/embed\/calculators\//, "/engineer/");

export function CopyValues({ name, values }: { name: string; values: Record<string, string> }) {
  const [note, setNote] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${ownPage()}#${name}=${new URLSearchParams(values)}`);
      setNote("Link copied");
    } catch {
      setNote("Your browser blocks copying");
    }
  };
  return (
    <span className="copy-link">
      <button type="button" onClick={() => void copy()} onBlur={() => setNote("")} title="A link to this page with these values in it. They are not sent to this website; whoever has the link can open it.">
        Copy link
      </button>
      <span role="status">{note}</span>
    </span>
  );
}
