import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { SwingTool } from "@/views/SwingTool";

export const metadata = pageMetadata("/engineer/transient-stability");

export default function Page() {
  return (
    <>
      <PageData href="/engineer/transient-stability" />
      <PageHead title="Critical clearing time calculator" lead="How long a fault may last before a generator loses synchronism, by the equal-area criterion and the swing equation. Move the clearing time and watch the two areas." />
      <div className="content per-unit-page">
        <section aria-label="Calculator">
          <SwingTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">What happens during a fault</h2>
          <p>
            A turbine pushes the rotor with a power <TeX math="P_m" />, and the grid takes <TeX math={String.raw`P_\text{max} \sin\delta`} /> from it. In a fault the grid takes less. The turbine does not notice at once, so the rotor speeds up and
            its angle <TeX math={String.raw`\delta`} /> to the grid grows:
          </p>
          <TeX display math={String.raw`\frac{H}{\pi f} \frac{d^2\delta}{dt^2} = P_m - P_\text{max} \sin\delta, \qquad P_\text{max} = \frac{E V}{X}`} />
          <p>
            <TeX math="E" /> is the voltage behind the transient reactance, <TeX math="V" /> that of the strong grid, and <TeX math="X" /> the reactance between them. When the protection opens the faulted line, <TeX math="X" /> is
            finite again and the rotor brakes, but it is going too fast by then and moves on for a while.
          </p>
          <h2 id="areas">Equal areas</h2>
          <p>
            Multiply the equation by the speed and integrate: the energy that the rotor gains is the area between <TeX math="P_m" /> and the curve. It turns back where the area in which it brakes is as large as the one in which it sped up. If that
            has not happened at <TeX math={String.raw`\delta_\text{max}`} />, where the curve falls below <TeX math="P_m" />, it speeds up again and is lost. Cleared exactly at the critical angle, the areas are equal at{" "}
            <TeX math={String.raw`\delta_\text{max}`} />:
          </p>
          <TeX display math={String.raw`\cos\delta_c = \frac{P_m(\delta_\text{max} - \delta_0) + P_3 \cos\delta_\text{max} - P_2 \cos\delta_0}{P_3 - P_2}`} />
          <p>
            Angles are in radians here. The areas give an angle, not a time: the time follows from the swing equation, and is proportional to <TeX math={String.raw`\sqrt{H}`} />. A machine with four times the inertia has twice as long.
          </p>
        </section>
        <section className="prose" aria-labelledby="limits">
          <h2 id="limits">What it leaves out</h2>
          <p>
            This is the classical model: one machine against a grid that does not move, a constant voltage behind the transient reactance, constant turbine power, no damping and no resistance. It is good for the first swing and for
            understanding. Voltage regulators, governors and several machines that swing against each other need a simulation of the whole system: <Link href="/learn/guides/transient-stability-python">a guide</Link> does it in Python for three machines, still with the classical model.
          </p>
          <p>
            Pmax during a fault in the middle of a line follows from a star-delta transformation, or from the reduced <Link href="/engineer/y-bus">Y-bus</Link>. The angle before the fault is a small{" "}
            <Link href="/learn/power-flow-fundamentals/power-flow">power flow</Link>.
          </p>
          <p>
            <a href={`${REPO_URL}/blob/main/web/src/engine/swing.test.ts`}>The tests</a> simulate 150 random machines with another method: cleared 2 % before the critical time all come back, and 2 % after it none does. Everything is
            calculated in your browser.
          </p>
          <p>
            <PracticeFor href="/engineer/transient-stability" />
          </p>
        </section>
        <CalculatorEmbed id="transient-stability" />
      </div>
    </>
  );
}
