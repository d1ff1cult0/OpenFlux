import Link from "next/link";
import { HubList } from "@/components/Hub";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { pageMetadata, PILLARS } from "@/site";

export const metadata = pageMetadata("/engineer/calculators");

export default function Page() {
  const items = PILLARS.flatMap((p) => p.items).filter((it) => it.within === "/engineer/calculators");
  return (
    <>
      <PageData href="/engineer/calculators" />
      <PageHead title="Calculators" lead="For exercises and quick checks. Each shows how its answer comes about, and calculates in your browser." />
      <div className="content">
        <HubList items={items} />
        <p className="calculators-more">
          For a whole network, use the <Link href="/engineer/grid">Grid workbench</Link>.
        </p>
      </div>
    </>
  );
}
