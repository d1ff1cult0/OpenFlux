import Image from "next/image";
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
          .filter((it) => it.href !== p.href && !it.within)
          .map((it) => (
            <li key={it.href}>
              {/* A picture of the page behind the link, which the text describes. */}
              <Image src={`/screens/tool-${it.href.split("/").pop()}.webp`} alt="" width={800} height={450} />
              <h2>
                <Link href={it.href}>{it.label}</Link>
              </h2>
              <p>{it.summary}</p>
            </li>
          ))}
      </ul>
      {children}
    </div>
  );
}
