import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { PILLARS, type Destination, type PillarId } from "@/site";

/** Pages with a picture of each, which the text describes. */
export function HubList({ items, under = false }: { items: Destination[]; /** Under a heading of their own. */ under?: boolean }) {
  const Heading = under ? "h3" : "h2";
  return (
    <ul className="hub-list">
      {items.map((it) => (
        <li key={it.href}>
          <Image src={`/screens/tool-${it.href.split("/").pop()}.webp`} alt="" width={800} height={450} />
          <Heading>
            <Link href={it.href}>{it.label}</Link>
          </Heading>
          <p>{it.summary}</p>
        </li>
      ))}
    </ul>
  );
}

/** Landing page of a pillar: what it is for and where to go, from the site map. */
export function Hub({ pillar, intro, children }: { pillar: PillarId; intro: ReactNode; children?: ReactNode }) {
  const p = PILLARS.find((x) => x.id === pillar)!;
  return (
    <div className="hub">
      <h1>{p.label}</h1>
      <p>{intro}</p>
      <HubList items={p.items.filter((it) => it.href !== p.href && !it.within)} />
      {children}
    </div>
  );
}
