"use client";

import { usePathname } from "next/navigation";
import { useEffect, useEffectEvent, useState } from "react";
import { SITE_URL } from "@/site";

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

const pageOf = (path: string) => path.replace(/^\/embed\/calculators\//, "/engineer/");

/** The address of the page, also when it is the calculator alone inside somebody else's page. */
export const ownPage = () => pageOf(window.location.pathname);

/** Prints the calculation, with on the paper where it comes from: `hash` holds its values. */
export function PrintCalculation({ hash = "" }: { hash?: string }) {
  const path = usePathname();
  return (
    <>
      <button type="button" onClick={() => window.print()} title="On paper or as a PDF: the values, the answer and the steps, without the rest of the page.">
        Print
      </button>
      <span className="print-only">
        Calculated with OpenFlux, {SITE_URL}
        {pageOf(path)}
        {/* Tables make a link that nobody can type, and they are on the paper already. */}
        {hash.length <= 200 && hash}
      </span>
    </>
  );
}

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
      <PrintCalculation hash={`#${name}=${new URLSearchParams(values)}`} />
      <span role="status">{note}</span>
    </span>
  );
}
