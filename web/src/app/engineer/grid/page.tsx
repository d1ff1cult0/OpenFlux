import type { Metadata } from "next";
import Link from "next/link";
import { StructuredData } from "@/components/StructuredData";
import { findCourse } from "@/learn/store";
import { pageMetadata, SITE_URL } from "@/site";
import { GridWorkbenchView } from "@/views/GridWorkbench";

export const metadata: Metadata = pageMetadata("/engineer/grid");

/**
 * Query parameters, which the view reads itself: `case` preselects a library case, `out=3,17` takes these
 * branches (1-based positions) out of service, `balance=1` balances its
 * generation; `add`, `set`, `load`, `method` and `qlimits` hold what "Copy link"
 * saw (engine/gridLink.ts). `from` names a network that another tool or a lesson
 * left in this tab (engine/current.ts). After "#", `network` is a whole network and `at` the places of
 * the buses, which the server does not get (engine/sharedNetwork.ts). And `lesson=<course>/<chapter>`
 * shows a link back to that lesson (resolved here, so only real lessons are linked).
 */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  let lesson: { href: string; title: string } | undefined;
  const [courseId, chapterId] = (one(q.lesson) ?? "").split("/");
  if (courseId && chapterId) {
    const course = findCourse(courseId);
    const chapter = course?.meta.chapters.find((c) => c.id === chapterId);
    if (course && chapter) lesson = { href: `/learn/${course.meta.id}/${chapter.id}`, title: chapter.title };
  }
  return (
    <>
      <GridWorkbenchView key={JSON.stringify(q)} lesson={lesson} />
      <About />
    </>
  );
}

/** Below the tool, for those who want to know what it does first. */
function About() {
  return (
    <section className="about-workbench">
      <StructuredData
        data={{
          "@type": "WebApplication",
          name: "OpenFlux Grid workbench",
          alternateName: "Online load flow calculator",
          url: `${SITE_URL}/engineer/grid`,
          description: "Build, import or open a transmission or distribution network and solve its AC or DC load flow in the browser.",
          applicationCategory: "EducationalApplication",
          operatingSystem: "Any",
          browserRequirements: "Requires JavaScript and WebAssembly",
          isAccessibleForFree: true,
          offers: { "@type": "Offer", price: 0, priceCurrency: "EUR" },
        }}
      />
      <div className="prose">
      <h2 id="about">A load flow calculator in your browser</h2>
      <p>
        The Grid workbench calculates the voltage at every bus of a power network, the flow through every line and transformer, and the losses. This is called a load flow or
        a power flow. It is free, and there is nothing to install and no account to make.
      </p>
      <h3>Calculate your own network</h3>
      <ol>
        <li>Press New. You get a slack bus, a line and a load, already solved.</li>
        <li>Select a bus and use Add connected bus, Add load, Add generator or Add shunt. Line to bus closes a ring.</li>
        <li>
          Select a line to fill it in from a standard type and a length, or enter its resistance, reactance and charging in per unit. The <Link href="/engineer/per-unit">per-unit calculator</Link> converts values in ohm or
          from a datasheet.
        </li>
        <li>Every change is solved at once. Drag buses to where you want them, and share the network with Copy link or save it with Export. Export also has the diagram, and the results as tables for LaTeX.</li>
      </ol>
      <p>
        You can also import a MATPOWER case (<code>.m</code>), a PSS/E file (<code>.raw</code>), a pandapower net or an OpenFlux file (<code>.json</code>), or start from one of the{" "}
        <Link href="/engineer/networks">test networks</Link>, such as the <Link href="/engineer/networks/pglib_case14_ieee">IEEE 14-bus system</Link>.
      </p>
      </div>
      <div className="prose">
      <h2>What it calculates</h2>
      <ul>
        <li>AC power flow with the Newton-Raphson method, until the largest mismatch is below 1e-8 per unit. The Solver tab shows every iteration.</li>
        <li>DC power flow, the linear approximation with active power only.</li>
        <li>Reactive power limits of generators, if you turn on Q limits.</li>
        <li>Every single outage of a line or transformer, with Screen outages. The <Link href="/engineer/lab">Simulation lab</Link> also does generators and pairs.</li>
      </ul>
      <p>
        The networks are balanced and in steady state. Unbalanced phases, dynamics and optimal power flow are not included; for short circuits there is <Link href="/engineer/short-circuit">a calculator</Link>. The results are compared with other
        programs on <Link href="/trust/validation">the validation page</Link>.
      </p>
      <h3>Learn how it works</h3>
      <p>
        <Link href="/learn/guides/three-bus-load-flow">A 3-bus load flow problem, solved step by step</Link> shows every number of a calculation by hand, and the course{" "}
        <Link href="/learn/power-flow-fundamentals">Power flow fundamentals</Link> explains the theory. For larger studies, the same engine is available{" "}
        <Link href="/engineer/install">in Python and as a command</Link>.
      </p>
      </div>
    </section>
  );
}
