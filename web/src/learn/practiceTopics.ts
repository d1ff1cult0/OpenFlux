import type { Kind } from "./practice";

const tex = String.raw;

export interface Topic {
  id: Kind;
  /** Heading of the page. */
  title: string;
  /** Title in search results, in the words people search with. */
  search: string;
  summary: string;
  /** The way to solve it; formulas between $, or a whole paragraph between $$. */
  method: string[];
  /** Calculator that does the same with other numbers. */
  tool?: { href: string; label: string };
}

/** The practice problems by kind, each with a page of its own at /learn/practice/{id}. */
export const TOPICS: Topic[] = [
  {
    id: "per-unit",
    title: "Lines in per unit",
    search: "Per-unit practice problems with solutions: lines",
    summary: "Base impedance, and the resistance and reactance of a line in per unit, from its length and values per kilometre.",
    method: [
      tex`Divide every value by the base of the same kind. The base impedance follows from the line voltage and the three-phase power, without a $\sqrt{3}$:`,
      tex`$$Z_\text{base} = \frac{V_\text{base}^2}{S_\text{base}}, \qquad z = \frac{(R' + jX')\,\ell}{Z_\text{base}}$$`,
      "With kV and MVA the result is in ohm.",
    ],
    tool: { href: "/engineer/per-unit", label: "Per-unit calculator" },
  },
  {
    id: "transformer",
    title: "Transformers on another base",
    search: "Per-unit change of base: practice problems, solutions",
    summary: "The short-circuit voltage of a transformer as a reactance in per unit, on the base of the network and in ohm.",
    method: [
      tex`The short-circuit voltage is the impedance in per unit on the rating of the transformer itself. To another base power and voltage:`,
      tex`$$x_\text{new} = x_\text{old} \cdot \frac{S_\text{new}}{S_\text{old}} \cdot \left(\frac{V_\text{old}}{V_\text{new}}\right)^2$$`,
      "A larger base power gives a larger per-unit value for the same transformer. In per unit the value is the same from both sides, in ohm it is not.",
    ],
    tool: { href: "/engineer/per-unit", label: "Per-unit calculator" },
  },
  {
    id: "transformer-tests",
    title: "Transformer tests",
    search: "Transformer open and short circuit test: solved problems",
    summary: "The series resistance and reactance of a transformer from its short-circuit test, and its efficiency with the iron losses of the open-circuit test.",
    method: [
      tex`In the short-circuit test the voltage is low, so there are nearly no iron losses. The meters show the resistance and the impedance, seen from the side where they are:`,
      tex`$$R = \frac{P_\text{sc}}{I_\text{sc}^2}, \qquad Z = \frac{V_\text{sc}}{I_\text{sc}}, \qquad X = \sqrt{Z^2 - R^2}$$`,
      tex`In the open-circuit test the current is low, so the power is that of the iron. Together, at a share $k$ of the rated current:`,
      tex`$$\eta = \frac{k S \cos\varphi}{k S \cos\varphi + k^2 P_\text{sc} + P_\text{oc}}$$`,
      tex`Here $P_\text{sc}$ is measured at the rated current, and $P_\text{oc}$ at the rated voltage.`,
    ],
    tool: { href: "/engineer/transformer-tests", label: "Transformer tests" },
  },
  {
    id: "current",
    title: "Three-phase power and losses",
    search: "Three-phase power practice problems with solutions",
    summary: "Line current, reactive power and cable losses of a balanced three-phase load, from its power, voltage and power factor.",
    method: [
      tex`With $V$ the line voltage and $P$ the power of the three phases together:`,
      tex`$$P = \sqrt{3}\, V I \cos\varphi, \qquad Q = P\tan\varphi, \qquad P_\text{loss} = 3 R I^2$$`,
      tex`The first has one $\sqrt{3}$ and the last a 3: there the current of one phase counts in each of the three conductors.`,
    ],
    tool: { href: "/engineer/three-phase-power", label: "Three-phase power" },
  },
  {
    id: "compensation",
    title: "Power factor correction",
    search: "Power factor correction practice problems with solutions",
    summary: "The size of a capacitor bank that raises the power factor of a load, and how much it lowers the losses in the line.",
    method: [
      "Capacitors change the reactive power and leave the active power as it is. So work with $Q = P\\tan\\varphi$ before and after:",
      tex`$$Q_c = P\,(\tan\varphi_1 - \tan\varphi_2)$$`,
      tex`At the same power and voltage the current is proportional to $1/\cos\varphi$, and the losses to its square.`,
    ],
    tool: { href: "/engineer/power-factor", label: "Power factor correction" },
  },
  {
    id: "line-geometry",
    title: "Line reactance and capacitance",
    search: "GMD and GMR practice problems: line inductance, capacitance",
    summary: "Geometric mean distance, reactance and capacitance per kilometre of a transposed overhead line with bundled conductors.",
    method: [
      tex`Take the geometric mean of the three distances between the phases, and of every distance within a bundle. For a bundle of two conductors at a distance $d$:`,
      tex`$$\text{GMD} = \sqrt[3]{D_{ab} D_{bc} D_{ca}}$$ $$\text{GMR}_\text{b} = \sqrt{\text{GMR} \cdot d}, \quad r_\text{b} = \sqrt{r \cdot d}$$`,
      tex`Then, per kilometre:`,
      tex`$$X' = 2\pi f \cdot 2 \cdot 10^{-4} \ln\frac{\text{GMD}}{\text{GMR}_\text{b}}\ \Omega$$ $$C' = \frac{55.63}{\ln(\text{GMD}/r_\text{b})}\ \text{nF}$$`,
      "The GMR is smaller than the radius because there is a magnetic field inside the conductor too. Charge sits on the surface, so the capacitance takes the radius itself.",
    ],
    tool: { href: "/engineer/line-parameters", label: "Line parameters from geometry" },
  },
  {
    id: "sag",
    title: "Sag of an overhead line",
    search: "Sag of an overhead line: practice problems with solutions",
    summary: "The sag and the length of a conductor between two supports, and how much lower it hangs when it gets warmer.",
    method: [
      tex`With the weight $w$ per metre, the span $S$ and the horizontal tension $H$, the conductor hangs nearly as a parabola:`,
      tex`$$D = \frac{wS^2}{8H}, \qquad L = S + \frac{8D^2}{3S}$$`,
      tex`Heat changes the length by $L\,\alpha\,\Delta\theta$. Turn the second formula around to get the new sag:`,
      tex`$$D = \sqrt{\tfrac38\, S\,(L - S)}$$`,
      "The conductor is only a little longer than the span, so a few centimetres more make a large difference in the sag.",
    ],
    tool: { href: "/engineer/sag-tension", label: "Sag and tension" },
  },
  {
    id: "cable-voltage-drop",
    title: "Voltage drop in a cable",
    search: "Voltage drop in a cable: practice problems with solutions",
    summary: "The voltage that a three-phase cable of low voltage loses, in volt and percent, and the greatest length for a limit of 3 %.",
    method: [
      tex`The current meets the resistance and the reactance of the cable. Of the voltage between the lines, with $\ell$ in km, it takes:`,
      tex`$$\Delta V = \sqrt{3}\, I\, \ell\, (R'\cos\varphi + X'\sin\varphi)$$`,
      "Divide by the voltage between the lines for the drop in percent. It is proportional to the length, so the greatest length follows from a ratio.",
    ],
    tool: { href: "/engineer/voltage-drop", label: "Voltage drop calculator" },
  },
  {
    id: "voltage-drop",
    title: "Voltage along a line",
    search: "Transmission line voltage drop: practice problems",
    summary: "The voltage and angle at the start of a line from the load, its power factor, and the resistance and reactance of the line.",
    method: [
      tex`Take the voltage at the load, $V_2$, as reference. With the line voltage in kV and the three-phase power in MW and Mvar:`,
      tex`$$V_1 = V_2 + \frac{RP + XQ}{V_2} + j\,\frac{XP - RQ}{V_2}$$`,
      "In a line with much more reactance than resistance, reactive power makes the difference in voltage, and active power the angle.",
    ],
    tool: { href: "/engineer/transmission-line", label: "Transmission line calculator" },
  },
  {
    id: "symmetrical-components",
    title: "Symmetrical components",
    search: "Symmetrical components: practice problems with solutions",
    summary: "The zero, positive and negative sequence of three unbalanced currents, and the current in the neutral.",
    method: [
      tex`With $a = 1\angle 120^\circ$, which turns a phasor by 120°, each component is a third of a sum:`,
      tex`$$I_0 = \tfrac13(I_a + I_b + I_c), \qquad I_1 = \tfrac13(I_a + aI_b + a^2I_c), \qquad I_2 = \tfrac13(I_a + a^2I_b + aI_c)$$`,
      "Turn the phasors first, write them with a real and an imaginary part, and then add. The neutral carries the sum of the three currents.",
    ],
    tool: { href: "/engineer/symmetrical-components", label: "Symmetrical components calculator" },
  },
  {
    id: "induction-motor",
    title: "Induction motors",
    search: "Induction motor practice problems with solutions: slip",
    summary: "Slip, the losses in the rotor, and the power and torque at the shaft of an induction motor, from its speed and what it takes from the grid.",
    method: [
      "Follow the power from the grid to the shaft. The synchronous speed gives the slip:",
      tex`$$n_s = \frac{120\, f}{\text{poles}}, \qquad s = \frac{n_s - n}{n_s}$$`,
      "What the stator does not lose, crosses the air gap. Of that, the share $s$ is lost in the rotor, and the rest becomes mechanical:",
      tex`$$P_\text{rotor} = s\, P_\text{gap}, \qquad P_\text{shaft} = (1 - s)\, P_\text{gap} - P_\text{rotational}$$`,
      tex`The torque at the shaft is its power over its own angular speed, $\omega = 2\pi n / 60$.`,
    ],
    tool: { href: "/engineer/induction-motor", label: "Induction motor calculator" },
  },
  {
    id: "synchronous-generator",
    title: "Synchronous generators",
    search: "Synchronous generator: practice problems with solutions",
    summary: "The EMF, the load angle and the pull-out power of a generator at its rating.",
    method: [
      tex`Work in per unit on the rating of the machine, with the terminal voltage $V$ as reference. The current is $I = (P - jQ)/V$, with $Q$ positive when the machine supplies it.`,
      tex`$$E = V + jX_s I, \qquad P = \frac{E V}{X_s}\sin\delta, \qquad Q = \frac{E V}{X_s}\cos\delta - \frac{V^2}{X_s}$$`,
      tex`$\delta$ is the angle of $E$. The active power is largest at $\delta = 90^\circ$; beyond that the machine loses step.`,
    ],
    tool: { href: "/engineer/synchronous-generator", label: "Synchronous generator calculator" },
  },
  {
    id: "y-bus",
    title: "The Y-bus matrix",
    search: "Y-bus matrix practice problems with solutions",
    summary: "Elements on and off the diagonal of the bus admittance matrix of three buses, with line charging.",
    method: [
      "The matrix can be written down by looking at the network:",
      tex`$$Y_{ii} = \sum_k \left( y_{ik} + j\frac{b_{ik}}{2} \right), \qquad Y_{ik} = -y_{ik}$$`,
      tex`On the diagonal is everything that is connected to the bus, with half of the charging of each line. Off the diagonal is minus the series admittance only. Remember that $1/(jx) = -j/x$.`,
    ],
    tool: { href: "/engineer/y-bus", label: "Y-bus calculator" },
  },
  {
    id: "dc-power-flow",
    title: "DC power flow",
    search: "DC power flow practice problems with solutions",
    summary: "Angles and line flows of a network with three buses in the linear (DC) power flow, solved by hand.",
    method: [
      "Loads are negative injections, in per unit. Leave out the row and column of the slack bus, and solve what remains:",
      tex`$$P = B\,\theta, \qquad B_{ii} = \sum_k \frac{1}{x_{ik}}, \qquad B_{ik} = -\frac{1}{x_{ik}}, \qquad P_{ik} = \frac{\theta_i - \theta_k}{x_{ik}}$$`,
      "The angles come out in radians.",
    ],
    tool: { href: "/engineer/newton-raphson", label: "Load flow, step by step" },
  },
  {
    id: "newton-raphson",
    title: "Newton-Raphson by hand",
    search: "Newton-Raphson load flow practice problems, solutions",
    summary: "One iteration of the Newton-Raphson load flow for two buses: mismatch, Jacobian, and the new voltage and angle.",
    method: [
      "One iteration has three steps: the mismatch between the given and the calculated powers, the Jacobian at the present voltages, and the correction.",
      tex`$$\begin{bmatrix} \Delta P \\ \Delta Q \end{bmatrix} = \begin{bmatrix} \partial P/\partial\theta & \partial P/\partial V \\ \partial Q/\partial\theta & \partial Q/\partial V \end{bmatrix} \begin{bmatrix} \Delta\theta \\ \Delta V \end{bmatrix}$$`,
      "A load is a negative injection. From a flat start without resistance the Jacobian is diagonal, so the two corrections are separate.",
    ],
    tool: { href: "/engineer/newton-raphson", label: "Load flow, step by step" },
  },
  {
    id: "n-1",
    title: "Parallel lines and N-1",
    search: "N-1 security practice problems: parallel lines",
    summary: "How power divides over two parallel lines, the most they can carry together, and how much is safe if one of them fails.",
    method: [
      "The angle over parallel lines is the same, so the line with the smaller reactance carries more:",
      tex`$$\frac{P_A}{P} = \frac{x_B}{x_A + x_B}$$`,
      "One line is full before the other, so the ratings do not add up. For N-1, the line that is left must carry everything, whichever of the two fails.",
    ],
    tool: { href: "/engineer/ptdf-lodf", label: "PTDF and LODF calculator" },
  },
  {
    id: "collapse",
    title: "The nose of the PV curve",
    search: "Voltage stability practice problems: maximum load",
    summary: "The largest load that a source can feed through a reactance, and the voltage at that point, for a given power factor.",
    method: [
      tex`For every load below the maximum there are two voltages. At the nose of the PV curve they meet. With a source of 1 pu, a reactance $x$ and a constant lagging power factor:`,
      tex`$$P_\text{max} = \frac{\cos\varphi}{2x(1 + \sin\varphi)}, \qquad V = \frac{1}{\sqrt{2(1 + \sin\varphi)}}$$`,
      "The voltage at the nose does not depend on the reactance. Reactive power that is made at the load moves the nose up.",
    ],
    tool: { href: "/engineer/pv-curve", label: "PV curve calculator" },
  },
  {
    id: "short-circuit",
    title: "Three-phase short circuits",
    search: "Three-phase short-circuit practice problems, solutions",
    summary: "Short-circuit current and power behind a transformer, from the short-circuit power of the grid and the data of the transformer.",
    method: [
      "Put everything on one base power, add the reactances up to the fault, and divide:",
      tex`$$x_\text{grid} = \frac{S_\text{base}}{S_k}, \qquad x_T = u_k \frac{S_\text{base}}{S_n}, \qquad I_k = \frac{1}{x_\text{grid} + x_T} \cdot \frac{S_\text{base}}{\sqrt{3}\, V}$$`,
      tex`$V$ is the base voltage of the side where the fault is.`,
    ],
    tool: { href: "/engineer/short-circuit", label: "Short-circuit calculator" },
  },
  {
    id: "ground-fault",
    title: "Faults to ground",
    search: "Line-to-ground fault practice problems with solutions",
    summary: "The current of a single line-to-ground fault with symmetrical components, for a generator with a grounding reactor.",
    method: [
      "For one phase to ground the positive, negative and zero sequence networks are in series:",
      tex`$$I_1 = I_2 = I_0 = \frac{V}{j(X_1 + X_2 + X_0 + 3X_n)}, \qquad I_a = 3 I_1$$`,
      "The grounding reactor counts three times, because the zero-sequence currents of the three phases all flow through it.",
    ],
    tool: { href: "/engineer/short-circuit", label: "Short-circuit calculator" },
  },
  {
    id: "relay-grading",
    title: "Overcurrent relays in series",
    search: "Overcurrent relay coordination: solved problems",
    summary: "The trip time of a standard inverse relay, and the time multiplier of the relay behind it for a given grading margin.",
    method: [
      tex`A standard inverse relay (IEC 60255) with pick-up current $I_s$ trips after:`,
      tex`$$t = \mathrm{TMS} \cdot \frac{0.14}{(I/I_s)^{0.02} - 1}$$`,
      "Calculate it for the relay nearest the fault and add the grading margin. Divide that by the time that the relay behind it would take with a multiplier of 1.",
      "Do this at the largest fault current: there two of these curves come closest.",
    ],
    tool: { href: "/engineer/relay-coordination", label: "Relay coordination calculator" },
  },
  {
    id: "clearing-time",
    title: "Critical clearing time",
    search: "Equal-area criterion practice problems with solutions",
    summary: "Critical clearing angle and time of a generator against a strong grid, by the equal-area criterion.",
    method: [
      "The rotor speeds up during the fault, and must be braked again before the largest angle at which it can still return. At the critical angle both areas are equal. If no power leaves during the fault, and the network is the same after it:",
      tex`$$\cos\delta_c = \frac{P_m}{P_\text{max}}(\delta_\text{max} - \delta_0) + \cos\delta_\text{max}, \qquad t_c = \sqrt{\frac{2H(\delta_c - \delta_0)}{\pi f P_m}}$$`,
      tex`Here $\delta_\text{max} = \pi - \delta_0$, and all angles are in radians.`,
    ],
    tool: { href: "/engineer/transient-stability", label: "Critical clearing time calculator" },
  },
  {
    id: "droop",
    title: "Droop and frequency",
    search: "Governor droop: practice problems with solutions",
    summary: "The frequency after a change of the load, and how two generators share it by their droop.",
    method: [
      tex`A droop of $R$ percent means that a drop of $R$ percent in frequency takes a generator from zero to its rated power. In MW per Hz:`,
      tex`$$K = \frac{P_\text{rated}}{(R / 100)\, f_0}$$`,
      "Both generators see the same frequency, so their values add up:",
      tex`$$\Delta f = \frac{-\Delta P}{K_1 + K_2}, \qquad \Delta P_1 = -K_1\, \Delta f$$`,
    ],
    tool: { href: "/engineer/frequency-control", label: "Frequency control calculator" },
  },
  {
    id: "dispatch",
    title: "Economic dispatch",
    search: "Economic dispatch practice problems with solutions",
    summary: "The cheapest way to share a demand over two power plants with quadratic costs, by equal incremental cost.",
    method: [
      tex`With costs $C = bP + cP^2$, move output from the plant with the higher marginal cost to the other one until they are equal:`,
      tex`$$b_1 + 2c_1 P_1 = b_2 + 2c_2 P_2 = \lambda, \qquad \lambda = \frac{P_D + \sum b_i/2c_i}{\sum 1/2c_i}$$`,
      "The marginal cost is the derivative, not the average cost.",
    ],
    tool: { href: "/engineer/economic-dispatch", label: "Economic dispatch calculator" },
  },
  {
    id: "congestion",
    title: "Prices with a full line",
    search: "Locational marginal price (LMP) practice problems",
    summary: "Dispatch, locational marginal price and congestion rent in a network of three buses with one full line.",
    method: [
      "Find how much of the output of each plant flows over the full line. In a triangle of equal lines that is two thirds over the direct line, and one third over the path of two lines. Then two equations give the outputs: the demand, and the full line.",
      tex`For the price at a bus, ask which changes serve one MW more there and leave the flow on the full line as it is:`,
      tex`$$\Delta P_1 + \Delta P_2 = 1, \qquad \tfrac{2}{3}\Delta P_1 + \tfrac{1}{3}\Delta P_2 = 0$$`,
      "The congestion rent is what the loads pay less what the plants receive.",
    ],
    tool: { href: "/engineer/locational-prices", label: "Calculator for locational prices" },
  },
];

export const topicPath = (id: string) => `/learn/practice/${id}`;

export interface Subject {
  /** In the address of a set: ?subject={id}. */
  id: string;
  title: string;
  kinds: Kind[];
}

/** The kinds by subject, in the order in which a course gets to them. */
export const SUBJECTS: Subject[] = [
  { id: "lines", title: "Lines and transformers", kinds: ["per-unit", "transformer", "transformer-tests", "line-geometry", "sag"] },
  { id: "loads", title: "Loads and voltage", kinds: ["current", "compensation", "cable-voltage-drop", "voltage-drop"] },
  { id: "load-flow", title: "Load flow", kinds: ["y-bus", "dc-power-flow", "newton-raphson", "n-1", "collapse"] },
  { id: "machines", title: "Machines and stability", kinds: ["induction-motor", "synchronous-generator", "clearing-time", "droop"] },
  { id: "faults", title: "Faults and protection", kinds: ["symmetrical-components", "short-circuit", "ground-fault", "relay-grading"] },
  { id: "prices", title: "Dispatch and prices", kinds: ["dispatch", "congestion"] },
];
