import type { Metadata } from "next";
import Link from "next/link";
import { PageHead } from "@/components/Shell";
import { ASSIGNMENT_CASES } from "@/engine/assignment";
import { labQuery } from "@/engine/lab";
import { PLAY_BUSES } from "@/engine/placing";
import { caseIndex, caseTitle } from "@/platform/caseLibrary";
import { pageMetadata, REPO_URL, SITE_URL } from "@/site";
import { AssignmentMaker, EmbedMaker } from "@/views/Teach";

export const metadata: Metadata = pageMetadata("/teach");

const GRID_EXAMPLE = "/engineer/grid?case=pglib_case14_ieee&set=b1s:0&load=1.1";
const LAB_EXAMPLE = `/engineer/lab?${labQuery({
  caseId: "pglib_case14_ieee",
  experiment: "n-1",
  method: "ac",
  direction: "load_and_generation",
  step: 0.05,
  overload: 100,
  elements: "branches",
  follow: true,
  load: null,
  qLimits: false,
  balance: false,
})}&run=1`;

export default async function TeachPage() {
  const cases = (await caseIndex())
    .filter((c) => c.tier === "core" && c.dispatch && c.buses <= PLAY_BUSES)
    .map((c) => ({ id: c.id, title: caseTitle(c), balance: c.dispatch === "balanced" }));
  return (
    <>
      <PageHead title="Teach with OpenFlux" lead="Networks that students can change, for your course page, your slides and your assignments. It runs in the browser, without accounts.">
        <a className="btn primary" href="#assignment">
          Make an assignment
        </a>
      </PageHead>
      <div className="content network-page teach">
        <section aria-labelledby="embed">
          <div className="prose">
            <h2 id="embed">A live network in your course page</h2>
            <p>
              Students take lines out with a click, scale the load, and see losses, voltages and overloads change. Paste the code into Moodle, Canvas or any page that allows an
              iframe.
            </p>
          </div>
          <EmbedMaker cases={cases} site={SITE_URL} />
        </section>

        <section className="prose" aria-labelledby="links">
          <h2 id="links">A study as a link</h2>
          <p>
            <b>Copy link</b> in the Grid workbench and the Simulation lab puts the whole study in the address, so students start where you stopped. This works for the networks of
            the library; a file you import stays in your browser.
          </p>
          <ul>
            <li>
              <Link href={GRID_EXAMPLE} prefetch={false}>
                IEEE 14-bus system, line 1 out, 110 % load
              </Link>
              : the network, every change to it (<code>set=b1s:0</code>) and the load (<code>load=1.1</code>), in the workbench.
            </li>
            <li>
              <Link href={LAB_EXAMPLE} prefetch={false}>
                Every single outage of the same system
              </Link>
              : the network, the experiment (<code>experiment=n-1</code>) and its settings (<code>method=ac</code>), in the lab. It runs when the link is opened.
            </li>
          </ul>
        </section>

        <section aria-labelledby="assignment">
          <div className="prose">
            <h2 id="assignment">An assignment with a different case for every student</h2>
            <p>
              Every student gets a load level and a line out of service. Each case has a solution, and no two have the same answers. The answers are computed in your browser
              and not stored anywhere.
            </p>
            <p>
              Students can read the numbers off the workbench too, and the link in their list shows them. The question therefore also asks for explanations; give those most of
              the marks.
            </p>
          </div>
          <AssignmentMaker cases={cases.filter((c) => ASSIGNMENT_CASES.includes(c.id))} />
        </section>

        <section className="prose" aria-labelledby="course">
          <h2 id="course">An open course to go with it</h2>
          <p>
            <Link href="/learn/power-flow-fundamentals">Power flow fundamentals</Link> goes from phasors to voltage collapse and is licensed under CC BY 4.0, so you may use and
            change it if you name the source. The chapters are Markdown files; <a href={`${REPO_URL}/blob/main/content/learn/README.md`}>the authoring guide</a> explains how to
            adapt them or write your own.
          </p>
        </section>
      </div>
    </>
  );
}
