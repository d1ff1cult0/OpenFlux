/**
 * Where the networks of the case library come from, and what to cite. Taken from the
 * headers of the case files (validation/cases). Cases of the difficult tier have their
 * reason in the corpus instead.
 */

export interface NetworkNote {
  about: string;
  cite?: string[];
  /** Something to do with this network: a link to the workbench with changes, and what one sees. */
  example?: { query: string; link: string; text: string };
}

const UW = "The data goes back to the Power Systems Test Case Archive of the University of Washington, converted there from the IEEE Common Data Format.";
const PEGASE = [
  "S. Fliscounakis, P. Panciatici, F. Capitanescu and L. Wehenkel, “Contingency ranking with respect to overloads in very large power systems taking into account uncertainty, preventive and corrective actions”, IEEE Transactions on Power Systems 28(4), 4909–4917, 2013. https://doi.org/10.1109/TPWRS.2013.2251015",
];
const BIRCHFIELD = ["A. B. Birchfield, T. Xu, K. M. Gegner, K. S. Shetye and T. J. Overbye, “Grid Structural Characteristics as Validation Criteria for Synthetic Networks”, IEEE Transactions on Power Systems, 2017."];
const RTS79 =
  "IEEE Reliability Test System Task Force of the Applications of Probability Methods Subcommittee, “IEEE reliability test system”, IEEE Transactions on Power Apparatus and Systems 98(6), 2047–2054, 1979.";
const GO = "It was made for the Grid Optimization Competition of ARPA-E.";

/** The paper of the library that the PGLib cases are from. */
export const PGLIB_PAPER = "S. Babaeinejadsarookolaee et al., “The Power Grid Library for Benchmarking AC Optimal Power Flow Algorithms”, arXiv:1908.02788.";

export const NETWORK_NOTES: Record<string, NetworkNote> = {
  case33bw: {
    about:
      "The feeder with which most papers on distribution networks compare: 33 buses at 12.66 kV, 32 lines in service and five open tie lines (33 to 37) for reconfiguration. As published it loses 202.7 kW, and the lowest voltage is 0.913 pu at bus 18.",
    example: { query: "&set=b7s:0,b9s:0,b14s:0,b32s:0,b33s:1,b34s:1,b35s:1,b36s:1", link: "Reconfigure it", text: ": the best of all radial layouts opens lines 7, 9, 14, 32 and 37, and loses 139.6 kW instead of 202.7" },
    cite: ["M. E. Baran and F. F. Wu, “Network reconfiguration in distribution systems for loss reduction and load balancing”, IEEE Transactions on Power Delivery 4(2), 1401–1407, 1989. https://doi.org/10.1109/61.25627"],
  },
  cigre_mv: {
    about:
      "The European medium-voltage benchmark of CIGRE task force C6.04.02, for studies of distributed generation: two 20 kV feeders on two 110/20 kV transformers. This version has no distributed generation, and its three open lines are out of service. Bus 0, the 110 kV grid, has number 100 here.",
    cite: ["CIGRE Task Force C6.04.02, “Benchmark Systems for Network Integration of Renewable and Distributed Energy Resources”, Technical Brochure 575, 2014."],
  },
  cigre_hv: {
    about: "The high-voltage benchmark of CIGRE task force C6.04.02: a transmission grid at 220 and 380 kV, with generators behind transformers from 22 kV. The bus numbers are those of pandapower plus one.",
    cite: ["CIGRE Task Force C6.04.02, “Benchmark Systems for Network Integration of Renewable and Distributed Energy Resources”, Technical Brochure 575, 2014."],
  },
  mv_oberrhein: {
    about: "A generic 20 kV network that comes with pandapower: two separate feeder groups, each with a 110/20 kV transformer. This is its high-load scenario, in which the 153 distributed generators produce nothing. Six lines are open.",
  },
  of_2bus: { about: "One line and one load: small enough to solve by hand. The exact solution is known in closed form, which is how the engine is checked on it." },
  of_3bus_xfmr: { about: "A loop with an off-nominal transformer tap and a phase shift, the two details of the branch model that are easiest to get wrong." },
  of_5bus_edge: { about: "An isolated bus, a branch out of service and generators at their limits, in one small network." },
  pglib_case3_lmbd: {
    about: "A three-bus loop used to show where the semidefinite relaxation of the optimal power flow succeeds and where it fails, depending on the limit of one line.",
    cite: ["B. C. Lesieutre, D. K. Molzahn, A. R. Borden and C. L. DeMarco, “Examining the Limits of the Application of Semidefinite Programming to Power Flow Problems”, 49th Annual Allerton Conference, 1492–1499, 2011."],
  },
  pglib_case5_pjm: {
    about: "A modified version of the five-bus system of PJM, with five generators, for economic studies.",
    cite: ["F. Li and R. Bo, “Small Test Systems for Power System Economic Studies”, IEEE Power & Energy Society General Meeting, 2010."],
  },
  pglib_case14_ieee: { about: `The IEEE test case with 14 buses, dated 1962. ${UW}` },
  pglib_case24_ieee_rts: { about: "The IEEE Reliability Test System of 1979.", cite: [RTS79] },
  pglib_case30_as: {
    about: "The 30-bus, six-generator system of a paper by Alsac and Stott on optimal power flow with security constraints.",
    cite: ["O. Alsac and B. Stott, “Optimal Load Flow with Steady State Security”, IEEE Transactions on Power Apparatus and Systems 93(3), 745–751, 1974."],
  },
  pglib_case30_ieee: { about: `The IEEE test case with 30 buses, dated 1961. ${UW}` },
  pglib_case39_epri: { about: "The 39-bus system of New England, put together from several publications that the case file lists, with generator limits and costs added." },
  pglib_case57_ieee: { about: `The IEEE test case with 57 buses, dated 1961. ${UW}` },
  pglib_case60_c: {
    about: "The Nordic32 system of a CIGRE task force on long-term dynamics (1995), extended for studies of the optimal power flow. Eight of its transformers change their tap under load.",
    cite: ["F. Capitanescu, “Suppressing ineffective control actions in optimal power flow problems”, IET Generation, Transmission & Distribution, 2020."],
  },
  pglib_case73_ieee_rts: {
    about: "Three copies of the 24-bus Reliability Test System, connected to each other. The optional DC link is not included.",
    cite: ["IEEE Reliability Test System Task Force of the Applications of Probability Methods Subcommittee, “IEEE reliability test system-96”, IEEE Transactions on Power Systems 14(3), 1010–1020, 1999.", RTS79],
  },
  pglib_case89_pegase: { about: "A small part of the European high-voltage grid in size and complexity, at 380, 220 and 150 kV, from the PEGASE project. The data is fictitious and not fit for planning the real grid.", cite: PEGASE },
  pglib_case118_ieee: { about: `The IEEE test case with 118 buses, dated 1961. ${UW} The base voltages were added later.` },
  pglib_case162_ieee_dtc: { about: `The IEEE dynamic test case with 17 generators, dated 1990. ${UW} This file holds the steady state only.` },
  pglib_case179_goc: { about: `A model loosely based on the network of the Western Systems Coordinating Council in North America. ${GO}` },
  pglib_case197_snem: {
    about: "The Tasmanian part of a synthetic model of the Australian National Electricity Market.",
    cite: [
      "F. Arraño-Vargas and G. Konstantinou, “Modular Design and Real-Time Simulators Toward Power System Digital Twins Implementation”, IEEE Transactions on Industrial Informatics. https://doi.org/10.1109/TII.2022.3178713",
      "Technical report on the data: https://arxiv.org/abs/2306.08176",
    ],
  },
  pglib_case200_activ: { about: "An entirely synthetic system placed in the central part of Illinois, at 230 and 115 kV. It resembles real grids statistically and contains no real line.", cite: BIRCHFIELD },
  pglib_case240_pserc: {
    about: "A reduced model of the western North American grid (WECC), made as a prototype for market design.",
    cite: ["J. Price and J. Goodin, “Reduced Network Modeling of WECC as a Market Design Prototype”, IEEE Power and Energy Society General Meeting, 2011."],
  },
  pglib_case300_ieee: { about: `The IEEE test case with 300 buses, dated 1991. ${UW} It has the phase shift of -11.4 degrees between buses 196 and 2040, which is 0 in MATPOWER's case300.` },
  pglib_case500_goc: { about: `A synthetic system. ${GO}`, cite: BIRCHFIELD },
  pglib_case588_sdet: { about: "A synthetic system made with the Sustainable Data Evolution Technology (SDET) tool." },
  pglib_case793_goc: { about: `A synthetic system made with the Sustainable Data Evolution Technology (SDET) tool. ${GO}` },
  pglib_case1354_pegase: { about: "Part of the European high-voltage grid in size and complexity, at 380 and 220 kV, from the PEGASE project. The data is fictitious and not fit for planning the real grid.", cite: PEGASE },
  pglib_case2383wp_k: { about: "The Polish 400, 220 and 110 kV networks at the winter peak of 1999–2000. Lines to neighbouring countries are replaced by loads or generators." },
};
