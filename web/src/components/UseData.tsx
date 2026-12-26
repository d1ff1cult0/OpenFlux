"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import type { Provenance } from "@/platform/types";
import { CiteData } from "./CiteData";
import { CopyCode } from "./CopyCode";

const noChange = () => () => {};

export interface DataLink {
  label: string;
  /** Path and query of the public API, without the format. */
  path: string;
}

/** The data on the page as files, and the lines that read them in Python. */
export function UseData({
  links,
  python,
  provenance,
  path,
  guide = { href: "/learn/guides/day-ahead-prices-python", label: "a year of prices, and what a battery could earn" },
}: {
  links: DataLink[];
  python: (url: (path: string) => string) => string;
  /** The sources of the figures on the page, and the page: what to cite. */
  provenance: Provenance[];
  path: string;
  guide?: { href: string; label: string };
}) {
  const origin = useSyncExternalStore(noChange, () => window.location.origin, () => "https://openflux.eu");
  const csv = (path: string) => `${path}&format=csv`;
  return (
    <section className="figure use-data" aria-labelledby="use-data">
      <div className="figure-head">
        <h2 id="use-data">Use this data</h2>
        <span className="sub">open licence (CC BY 4.0), no account</span>
      </div>
      <div className="figure-body">
        <p>
          {links.map((l) => (
            <a key={l.path} href={csv(l.path)} download>
              {l.label} (CSV)
            </a>
          ))}
          <Link href="/engineer/api">All of the API</Link>
          <Link href={guide.href}>Guide: {guide.label}</Link>
        </p>
        <CopyCode label="reading this data in Python">{python((path) => origin + csv(path))}</CopyCode>
        <CiteData provenance={provenance} path={path} />
      </div>
    </section>
  );
}
