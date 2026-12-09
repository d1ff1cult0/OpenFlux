import Link from "next/link";
import type { ReactNode } from "react";
import { PILLARS, type PillarId } from "@/site";

/** Landing page of a pillar: what it is for and where to go, from the site map. */
export function Hub({ pillar, intro, children }: { pillar: PillarId; intro: ReactNode; children?: ReactNode }) {
  const p = PILLARS.find((x) => x.id === pillar)!;
  return (
    <div className="hub">
      <h1>{p.label}</h1>
      <p>{intro}</p>
      <ul className="hub-list">
        {p.items
          .filter((it) => it.href !== p.href)
          .map((it) => (
            <li key={it.href}>
              <Link href={it.href}>{it.label}</Link>
              <p>{it.summary}</p>
            </li>
          ))}
      </ul>
      {children}
    </div>
  );
}
