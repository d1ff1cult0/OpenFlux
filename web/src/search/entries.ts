import { spoken } from "../learn/model";
import { TOPICS, topicPath } from "../learn/practiceTopics";
import { listCourses, loadChapter } from "../learn/store";
import { caseIndex, caseTitle } from "../platform/caseLibrary";
import { OPEN_PRICE_ZONES, pricePath } from "../platform/catalog";
import { PILLARS } from "../site";
import type { Entry } from "./match";

/** What people type who need a page, where its title and summary do not say it. */
const WORDS: Record<string, string> = {
  "/engineer/install": "install pip package pypi download python colab windows mac linux mcp claude chatgpt ai assistant docker rust",
  "/engineer/three-phase-power": "amps wye y motor full load current hp horsepower power triangle active reactive apparent impedance driefasig vermogen stroom ster driehoek drehstrom leistung strom stern dreieck puissance triphase courant etoile",
  "/engineer/voltage-drop": "cable size sizing wire size conductor awg section wiring spanningsval kabel doorsnede spannungsfall spannungsabfall querschnitt chute de tension",
  "/engineer/pv-curve": "voltage stability collapse nose curve maximum power transfer loadability spanningsstabiliteit spannungsstabilität",
  "/engineer/power-factor": "capacitor bank power triangle cos phi arbeidsfactor condensator blindleistung kompensation facteur de puissance",
  "/engineer/frequency-control": "load frequency control lfc agc droop governor inertia nadir rocof rate of change primary reserve fcr swing blackout frequentieregeling statiek inertie frequenzregelung statik trägheit réglage de fréquence statisme inertie",
  "/engineer/induction-motor": "asynchronous machine slip torque speed curve pull-out breakdown starting current star-delta starter synchronous speed poles rpm equivalent circuit asynchrone motor inductiemotor asynchronmotor drehmoment schlupf moteur asynchrone glissement couple",
  "/engineer/relay-coordination": "idmt tms time dial time multiplier setting inverse time curve iec 60255 c37.112 protection grading discrimination selectivity pickup plug setting tcc 50 51 overstroombeveiliging relais selectiviteit überstromschutz staffelung schutz protection à maximum de courant sélectivité",
  "/engineer/transformer-short-circuit": "fault level breaker breaking capacity icu isc ik peak current prospective low voltage protection x/r xr ratio kortsluiting kortsluitstroom kurzschluss kurzschlussstrom court-circuit",
  "/engineer/short-circuit": "fault level breaker protection earth ground kortsluiting kurzschluss court-circuit",
  "/engineer/transient-stability": "inertia h constant rotor angle",
  "/engineer/line-rating": "ampacity thermal limit dynamic line rating dlr static rating conductor temperature current carrying capacity acsr drake ieee 738 cigre 601 weather wind cooling belastbaarheid stroombelastbaarheid geleider strombelastbarkeit freileitungsmonitoring leiterseil capacité de transport intensité admissible",
  "/engineer/sag-tension": "overhead conductor catenary parabola clearance stringing table ruling span change of state ice wind creep drake acsr doorhang spankracht hoogspanningslijn durchhang seilzug freileitung flèche tension mécanique portée",
  "/engineer/line-parameters": "gmr gmd inductance capacitance bundle typical values ohm per km 110 kv 220 kv 380 kv 400 kv",
  "/engineer/transmission-line": "surge impedance sil characteristic natural load ferranti",
  "/engineer/locational-prices": "optimal power flow opf nodal pricing congestion shadow price",
  "/explore/prices": "stroomprijs stroomprijzen elektriciteitsprijs elektriciteitsprijzen dynamisch tarief strompreis strompreise borsenstrompreis prix de l'electricite epex negative cheap hours widget embed iframe",
  "/explore/overview": "co2 emissions generation mix solar wind nuclear gas import export flows",
  "/explore/battery": "storage bess energy arbitrage revenue income profit home battery thuisbatterij batterij opbrengst verdienen batteriespeicher speicher erlöse stockage batterie revenus cycles spread",
  "/explore/markets": "csv download history negative prices",
  "/engineer/api": "csv json download rest endpoint data",
  "/engineer/newton-raphson": "homework check answer by hand 3-bus three-bus problem",
  "/engineer/grid": "import open file matpower pandapower psse draw diagram figure export svg pdf latex simulator lastfluss loadflow ecoulement de puissance",
  "/engineer/lab": "open file matpower pandapower psse figure export svg csv solar park pv wind farm hosting connect connection feeder fit mw",
  "/engineer/convert": "import open file",
  "/engineer/per-unit": "ohm km datasheet",
  "/learn/practice": "homework exercises quiz test exam",
  "/teach": "teacher lecturer professor homework exercises quiz exam class students moodle canvas question bank xml embed iframe widget",
  "/learn/guides/cgmes-python": "cim cgmes xml entso-e entsoe grid model exchange eq ssh tp sv profile boundary import open file",
  "/learn/guides/connection-capacity": "solar park pv wind farm hosting connect grid connection",
  "/learn/guides/hosting-capacity": "solar park pv rooftop feeder low voltage rise",
};

/** Every public page, with what it is about. Private courses are not in it. */
export async function entries(): Promise<Entry[]> {
  const tools = PILLARS.flatMap((p) =>
    p.items
      .filter((i) => !i.planned)
      .map((i): Entry => ({ href: i.href, title: i.label, kind: i.within === "/engineer/calculators" ? "Calculator" : p.id === "engineer" ? "Tool" : p.id === "explore" ? "Data" : "Page", also: i.search, text: i.summary })),
  );
  const lessons = listCourses()
    .filter((c) => c.meta.visibility === "public")
    .flatMap((course) =>
      course.meta.chapters.map((c): Entry => {
        const sections = loadChapter(course, c.id)?.sections ?? [];
        return { href: `/learn/${course.meta.id}/${c.id}`, title: c.title, kind: course.meta.id === "guides" ? "Guide" : "Lesson", text: c.summary ?? "", sections: sections.map((s) => [spoken(s.c), s.id]) };
      }),
    );
  const networks = (await caseIndex()).map((c): Entry => ({ href: `/engineer/networks/${c.id}`, title: caseTitle(c), kind: "Network", text: `${c.buses} buses, ${c.branches} branches. Data, solution and download for MATPOWER and PSS/E.` }));
  const practice = TOPICS.map((t): Entry => ({ href: topicPath(t.id), title: `Practice: ${t.title}`, kind: "Practice", also: t.search, text: t.summary }));
  const prices = OPEN_PRICE_ZONES.map((z): Entry => ({ href: pricePath(z), title: `Electricity price ${z.name}`, kind: "Data", also: z.code, text: "Every hour of today and tomorrow, the cheapest hours to come, and month by month." }));
  const all = [...tools, ...lessons, ...practice, ...prices, ...networks, { href: "/about", title: "About OpenFlux", kind: "Page", text: "Who makes it, and how to contribute." }];
  return all.map((e): Entry => (WORDS[e.href] ? { ...e, words: WORDS[e.href] } : e));
}
