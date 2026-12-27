import Link from "next/link";
import { CalculatorEmbed } from "@/components/CalculatorEmbed";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { synchronous } from "@/engine/inductionMotor";
import { TeX } from "@/learn/math";
import { PracticeFor } from "@/learn/PracticeFor";
import { pageMetadata, REPO_URL } from "@/site";
import { InductionMotorTool } from "@/views/InductionMotorTool";

export const metadata = pageMetadata("/engineer/induction-motor");

const POLES = [2, 4, 6, 8, 10, 12];
const speed = (hz: number, poles: number, slip = 0) => ((1 - slip) * synchronous({ hz, poles })).toFixed(0);

export default function Page() {
  return (
    <>
      <PageData href="/engineer/induction-motor" />
      <PageHead title="Induction motor" lead="Current, torque, power and efficiency of a three-phase induction motor from its equivalent circuit, with the torque-speed curve, the start and every step." />
      <div className="content per-unit-page transmission-page">
        <section aria-label="Calculator">
          <InductionMotorTool />
        </section>
        <section className="prose" aria-labelledby="how">
          <h2 id="how">How it is calculated</h2>
          <p>
            The field of the stator turns at the synchronous speed, and the rotor stays a little behind. That difference, as a share of the synchronous speed, is the slip:
          </p>
          <TeX display math={String.raw`n_s = \frac{120\, f}{\text{poles}}, \qquad s = \frac{n_s - n}{n_s}`} />
          <p>
            Per phase, the motor is a circuit like that of a transformer. The rotor is a resistance <TeX math="R_2/s" /> with the reactance <TeX math="X_2" />, parallel to the magnetizing reactance <TeX math="X_m" />, behind the stator <TeX math="R_1 + jX_1" />. The power in <TeX math="R_2/s" /> is what crosses the air gap, and gives the torque:
          </p>
          <TeX display math={String.raw`T = \frac{P_\text{gap}}{\omega_s} = \frac{3\, I_2^2\, R_2/s}{\omega_s}`} />
          <p>
            Of that power, the share <TeX math="s" /> becomes heat in the rotor, and the share <TeX math="1 - s" /> becomes mechanical. So a motor with much slip has a poor efficiency.
          </p>
          <p>
            At standstill <TeX math="s = 1" />, so the rotor is nearly a short circuit: the current is several times that at full load. Started in star, a motor for delta gets <TeX math={String.raw`1/\sqrt{3}`} /> of the voltage on each winding. The current in the line and the torque are then a third.
          </p>
        </section>
        <section className="prose" aria-labelledby="table">
          <h2 id="table">Table: speed by number of poles</h2>
          <p>Synchronous speed in rpm, and as an example the speed with a slip of 3 %.</p>
          <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Speed by number of poles">
            <table>
              <thead>
                <tr>
                  <th scope="col">Poles</th>
                  <th scope="col">50 Hz</th>
                  <th scope="col">with 3 %</th>
                  <th scope="col">60 Hz</th>
                  <th scope="col">with 3 %</th>
                </tr>
              </thead>
              <tbody>
                {POLES.map((poles) => (
                  <tr key={poles}>
                    <th scope="row">{poles}</th>
                    <td>{speed(50, poles)}</td>
                    <td>{speed(50, poles, 0.03)}</td>
                    <td>{speed(60, poles)}</td>
                    <td>{speed(60, poles, 0.03)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section className="prose" aria-labelledby="input">
          <h2 id="input">What to fill in</h2>
          <ul>
            <li>
              <strong>Poles and speed:</strong> the plate has the speed at full load. The synchronous speed just above it gives the number of poles: 1460 rpm at 50 Hz is a motor with 4.
            </li>
            <li>
              <strong>Circuit:</strong> the values of one winding, with the rotor seen from the stator. They follow from a test without load and one with the rotor blocked, or are in the exercise.
            </li>
            <li>
              <strong>Friction, iron and stray losses:</strong> taken together and as the same at every speed. If the exercise has a resistance for the iron losses in the circuit, its power goes here.
            </li>
          </ul>
          <p>
            The rotor of a real motor has more resistance at the start than at full speed, on purpose, and its reactances saturate. The start is therefore an estimate here: for a real motor, use the values of its maker. It is for learning.
          </p>
        </section>
        <section className="prose" aria-labelledby="next">
          <h2 id="next">Then what?</h2>
          <ul>
            <li>
              <PracticeFor href="/engineer/induction-motor" />
            </li>
            <li>
              The voltage that its cable loses: <Link href="/engineer/voltage-drop">voltage drop</Link>.
            </li>
            <li>
              Capacitors for its power factor: <Link href="/engineer/power-factor">power factor correction</Link>.
            </li>
            <li>
              The machine that feeds the grid: <Link href="/engineer/synchronous-generator">synchronous generator</Link>.
            </li>
          </ul>
          <p>
            It starts with <a href="https://andymikeknight.github.io/machines/induction/im_circuit_examples.html">an example of the University of Calgary</a>, with the X₂ of its solution, 0.765 Ω. That page gives an efficiency of 88.9 %, but its own powers, 55.95 kW of 61.8 kW, make 90.5 %. The <a href={`${REPO_URL}/blob/main/web/src/engine/inductionMotor.test.ts`}>tests</a> compare it with that one and with <a href="https://my.ece.utah.edu/~ece3600/Notes_Ind_mot_Ex.pdf">examples of the University of Utah</a>. Everything is calculated in your browser.
          </p>
        </section>
        <CalculatorEmbed id="induction-motor" />
      </div>
    </>
  );
}
