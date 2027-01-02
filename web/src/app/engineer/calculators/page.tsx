import Link from "next/link";
import { calculatorGroups } from "@/calculatorGroups";
import { HubList } from "@/components/Hub";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { pageMetadata } from "@/site";

export const metadata = pageMetadata("/engineer/calculators");

export default function Page() {
  const groups = calculatorGroups();
  return (
    <>
      <PageData href="/engineer/calculators" />
      <PageHead title="Calculators" lead="For exercises and quick checks. Each shows how its answer comes about, and calculates in your browser." />
      <div className="content">
        <nav className="jump" aria-label="Subjects">
          {groups.map((g) => (
            <a key={g.id} href={`#${g.id}`}>
              {g.title}
            </a>
          ))}
        </nav>
        {groups.map((g) => (
          <section key={g.id} className="calculator-group">
            <h2 id={g.id}>{g.title}</h2>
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
