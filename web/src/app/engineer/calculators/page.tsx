import Link from "next/link";
import { HubList } from "@/components/Hub";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { pageMetadata, PILLARS } from "@/site";

export const metadata = pageMetadata("/engineer/calculators");

const GROUPS: [title: string, pages: string[]][] = [
  ["Load flow", ["newton-raphson", "y-bus", "ptdf-lodf"]],
  ["Lines and transformers", ["per-unit", "transformer-tests", "transmission-line", "line-parameters"]],
  ["Cables and loads", ["three-phase-power", "voltage-drop", "power-factor"]],
  ["Machines and stability", ["induction-motor", "synchronous-generator", "transient-stability"]],
  ["Faults and protection", ["transformer-short-circuit", "symmetrical-components", "short-circuit", "relay-coordination"]],
  ["Dispatch and prices", ["economic-dispatch", "locational-prices"]],
];

export default function Page() {
  const items = PILLARS.flatMap((p) => p.items).filter((it) => it.within === "/engineer/calculators");
  const groups = GROUPS.map(([title, pages]) => ({ title, items: pages.map((page) => items.find((it) => it.href === `/engineer/${page}`)!) }));
  const lost = items.find((it) => !groups.some((g) => g.items.includes(it)));
  if (lost) throw new Error(`${lost.href} is in no group of calculators`);
  return (
    <>
      <PageData href="/engineer/calculators" />
      <PageHead title="Calculators" lead="For exercises and quick checks. Each shows how its answer comes about, and calculates in your browser." />
      <div className="content">
        {groups.map((g) => (
          <section key={g.title} className="calculator-group">
            <h2>{g.title}</h2>
            <HubList items={g.items} under />
          </section>
        ))}
        <p className="calculators-more">
          For a whole network, use the <Link href="/engineer/grid">Grid workbench</Link>. To practise, there are <Link href="/learn/practice">problems with new numbers</Link> every time.
        </p>
      </div>
    </>
  );
}
