import type { Metadata } from "next";
import { Fragment } from "react";
import Link from "next/link";
import { calculatorGroups } from "@/calculatorGroups";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { ASSIGNMENT_CASES } from "@/engine/assignment";
import { labQuery } from "@/engine/lab";
import { PLAY_BUSES } from "@/engine/placing";
import { caseIndex, caseTitle } from "@/platform/caseLibrary";
import { LAST_SET } from "@/learn/practice";
import { SUBJECTS, TOPICS } from "@/learn/practiceTopics";
import { pageMetadata, REPO_URL, SITE_URL } from "@/site";
import { AssignmentMaker, EmbedMaker } from "@/views/Teach";
import { MoodleMaker } from "@/views/MoodleMaker";

export const metadata: Metadata = pageMetadata("/teach");

const GRID_EXAMPLE = "/engineer/grid?case=pglib_case14_ieee&set=b1s:0&load=1.1";
const LAB_EXAMPLE = `/engineer/lab?${labQuery({
  caseId: "pglib_case14_ieee",
  experiment: "n-1",
  method: "ac",
  direction: "load_and_generation", connect: "generation", secure: false,
  step: 0.05,
  overload: 100, rating: "a",
  elements: "branches",
  follow: true,
  load: null,
  qLimits: false,
  balance: false,
})}&run=1`;

/** Chapter, title, learning outcome, exercises that go with it, and hours of study. */
const OUTCOMES = [
  ["per-unit", "Per unit", "convert a network with transformers to one base", "1", 2],
  ["three-phase", "Three-phase systems", "compute currents, losses, compensation and the voltage drop over a line, and say when one phase is enough", "2", 2],
  ["network-model", "Network model", "derive the branch model with tap and phase shift, and assemble an admittance matrix", "3 to 5", 4],
  ["power-flow", "Power flow", "set up the equations, do a Newton-Raphson iteration by hand, and say when the DC approximation is good enough", "6 to 8, 13", 6],
  ["security", "Security and voltage collapse", "judge N-1 security, use PTDF and LODF, and find the largest load of a network", "9, 10, 14", 5],
  ["year-of-operation", "A year of operation", "compute energy, losses and overload hours from profiles, and name what an hourly series leaves out", "11, 12", 3],
] as const;

const CONTENTS = [
  ["embed", "Live network"],
  ["calculators", "Calculators"],
  ["links", "A study as a link"],
  ["assignment", "A case per student"],
  ["moodle", "Moodle quiz"],
  ["course", "Open course"],
];

export default async function TeachPage() {
  const cases = (await caseIndex())
    .filter((c) => c.tier !== "difficult" && c.dispatch && c.buses <= PLAY_BUSES)
    .map((c) => ({ id: c.id, title: caseTitle(c), balance: c.dispatch === "balanced" }));
  return (
    <>
      <PageData href="/teach" type="LearningResource" learningResourceType="Assignments and interactive networks" audience={{ "@type": "EducationalAudience", educationalRole: "teacher" }} />
      <PageHead title="Teach with OpenFlux" lead="Networks that students can change, for your course page, your slides and your assignments. It runs in the browser, without accounts.">
        <a className="btn primary" href="#assignment">
          Make an assignment
        </a>
      </PageHead>
      <div className="content network-page teach">
        <nav className="page-contents" aria-label="On this page">
          <ul>
            {CONTENTS.map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`}>{label}</a>
              </li>
            ))}
          </ul>
        </nav>
        <section aria-labelledby="embed">
          <div className="prose">
            <h2 id="embed">A live network in your course page</h2>
            <p>
              Students take lines out with a click, scale the load, and see losses, voltages and overloads change. Paste the code into Moodle, Canvas or any page that allows an
              iframe: in Moodle, open the source code view of the text editor first. It can be a network of the library, or your own.
            </p>
          </div>
          <EmbedMaker cases={cases} site={SITE_URL} />
        </section>

        <section className="prose" aria-labelledby="calculators">
          <h2 id="calculators">Calculators for checking homework</h2>
          <p>
            They take the numbers of any exercise, and show the steps or formulas next to the answer. <i>Copy link</i> puts your own exercise in a link for the class, and
            students can send you theirs. At the bottom of each is the code to put it on your course page.
          </p>
          <ul>
            {calculatorGroups().map((g) => (
              <li key={g.title}>
                <b>{g.title}:</b>{" "}
                {g.items.map((it, i) => (
                  <Fragment key={it.href}>
                    {i > 0 && ", "}
                    <Link href={it.href}>{it.label}</Link>
                  </Fragment>
                ))}
              </li>
            ))}
          </ul>
          <p>
            What each does is on <Link href="/engineer/calculators">the page with all calculators</Link>.
          </p>
          <p>
            For a programming assignment, students can compare their own code with the guides on <Link href="/learn/guides/gauss-seidel-python">Gauss-Seidel</Link>,{" "}
            <Link href="/learn/guides/newton-raphson-python">Newton-Raphson</Link>, <Link href="/learn/guides/fast-decoupled-python">fast decoupled</Link> and the <Link href="/learn/guides/backward-forward-sweep">backward/forward sweep</Link> in Python, or <Link href="/learn/guides/newton-raphson-matlab">in MATLAB</Link>.
          </p>
        </section>

        <section className="prose" aria-labelledby="links">
          <h2 id="links">A study as a link</h2>
          <p>
            <b>Copy link</b> in the Grid workbench and the Simulation lab puts the whole study in the address, so students start where you stopped.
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
            <li>
              A network of your own, such as the one in your exercise: press New or Import in the <Link href="/engineer/grid">workbench</Link>, and then Copy link. The buses stay where you dragged them. A small network
              is in the link itself, so nothing is stored on this website.
            </li>
          </ul>
        </section>

        <section aria-labelledby="assignment">
          <div className="prose">
            <h2 id="assignment">An assignment with a different case for every student</h2>
            <p>
              Take a network of the library, or your own. Every student gets a load level and a line out of service. Each case has a solution, and no two have the same answers. The answers are computed in your browser
              and not stored anywhere.
            </p>
            <p>
              Students can read the numbers off the workbench too, and the link in their list shows them. The question therefore also asks for explanations; give those most of
              the marks.
            </p>
          </div>
          <AssignmentMaker cases={cases.filter((c) => ASSIGNMENT_CASES.includes(c.id))} />
        </section>

        <section aria-labelledby="moodle">
          <div className="prose">
            <h2 id="moodle">Problems for a Moodle quiz</h2>
            <p>
              The <Link href="/learn/practice">practice problems</Link> as a question bank, with other numbers in every variant. Moodle marks the answers, gives a hint for a common mistake, and shows the worked
              solution afterwards.
            </p>
          </div>
          <MoodleMaker subjects={SUBJECTS.map(({ title, kinds }) => ({ title, kinds: kinds.map((id) => ({ id, title: TOPICS.find((x) => x.id === id)!.title })) }))} />
          <div className="prose">
            <ol>
              <li>
                In your Moodle course, open <i>Question bank</i>, then <i>Import</i>. Choose <i>Moodle XML format</i> and the file. The questions come in a category per kind.
              </li>
              <li>
                In the quiz, add <i>a random question</i> from a category. Every student then gets one of its variants.
              </li>
            </ol>
            <p>
              Students can find the same problems with their solutions on this website. For a test that counts, take another first set and keep its number to yourself. The import and the marking were tested in Moodle 4.5.
            </p>
          </div>
        </section>

        <section className="prose" aria-labelledby="course">
          <h2 id="course">An open course to go with it</h2>
          <p>
            <Link href="/learn/power-flow-fundamentals">Power flow fundamentals</Link> goes from phasors to voltage collapse and is licensed under CC BY 4.0, so you may use and
            change it if you name the source. The chapters are Markdown files; <a href={`${REPO_URL}/blob/main/content/learn/README.md`}>the authoring guide</a> explains how to
            adapt them or write your own.
          </p>
          <p>
            What students can do after each chapter, with a suggestion for the hours of study, reading and exercises together. <Link href="/learn/power-flow-fundamentals/exercises">Fourteen
            exercises</Link> with worked solutions go with the chapters; a test computes their results again.
            For drill, the <Link href="/learn/practice">practice problems</Link> come in {LAST_SET.toLocaleString("en")} sets with other numbers, and a link such as <Link href="/learn/practice?set=12" rel="nofollow">set 12</Link> gives
            the whole class the same one.
          </p>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Chapter</th>
                  <th scope="col">Students can</th>
                  <th scope="col">Exercises</th>
                  <th scope="col" className="num">Hours</th>
                </tr>
              </thead>
              <tbody>
                {OUTCOMES.map(([id, chapter, can, exercises, hours]) => (
                  <tr key={id}>
                    <td>
                      <Link href={`/learn/power-flow-fundamentals/${id}`}>{chapter}</Link>
                    </td>
                    <td style={{ whiteSpace: "normal", minWidth: 220 }}>{can}</td>
                    <td>{exercises}</td>
                    <td className="num">{hours}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}
