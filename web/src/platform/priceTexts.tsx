import Link from "next/link";
import type { ReactNode } from "react";
import type { Zone } from "./catalog";
import type { PriceLang } from "./priceLang";
import { HOME_BATTERY } from "./priceLang";

/** The words of the pages with the prices of a zone. `eur` is a price in €/MWh and `ct` in cents per kWh, already written out. */
export interface PriceTexts {
  /** For names of days and months. */
  locale: string;
  /** In a few words, for a small frame on another site. */
  short: (name: string) => string;
  title: (name: string) => string;
  description: (name: string) => string;
  heading: (name: string) => string;
  lead: (today: string, tomorrow: string | null) => string;
  /** "02:00 again", on the day on which the clock goes back. */
  again: string;
  now: string;
  today: string;
  tomorrow: string;
  averageToday: string;
  averageTomorrow: string;
  averageWeek: string;
  perKwh: (ct: string) => string;
  until: (time: string) => string;
  sameWeek: string;
  otherWeek: (eur: string, less: boolean) => string;
  cheapest: string;
  cheapestSub: string;
  inARow: string;
  when: string;
  ct: string;
  perHour: string;
  perHourSub: string;
  /** The latest prices there are, when those of today are missing. */
  lastDay: (day: string) => string;
  from: string;
  keyLow: string;
  keyHigh: string;
  keyNow: string;
  csv: (quarters: boolean) => string;
  notYet: (swiss: boolean) => string;
  missing: (market: string) => ReactNode;
  months: string;
  month: string;
  soFar: string;
  average: string;
  lowest: string;
  highest: string;
  negative: string;
  earlier: string;
  aboutTitle: string;
  about: (zone: Zone, quarters: boolean, market: string) => ReactNode;
  source: string;
  /** With {source} and {time}, when the source does not answer. English has the words of OutdatedNotice. */
  outdated?: string;
  embed: string;
  embedText: (path: string) => ReactNode;
  otherZones: string;
  widget: {
    now: string;
    average: string;
    summary: (day: string, mean: string, low: string, lowAt: string, high: string, highAt: string) => string;
    missing: string;
    foot: (time: string) => string;
    more: string;
  };
}

const en: PriceTexts = {
  locale: "en-GB",
  short: (name) => `Electricity price ${name}`,
  title: (name) => `Electricity price ${name}: today and tomorrow`,
  description: (name) => `Day-ahead electricity prices in ${name} for every hour of today and tomorrow, the cheapest hours to come, and the average of every month of the last two years.`,
  heading: (name) => `Electricity price in ${name}`,
  lead: (today, tomorrow) => `${today}${tomorrow ? ` and ${tomorrow}` : ""}, hour by hour. These are wholesale prices, before taxes, grid costs and the margin of a supplier.`,
  again: "again",
  now: "Now",
  today: "Today",
  tomorrow: "Tomorrow",
  averageToday: "Average today",
  averageTomorrow: "Average tomorrow",
  averageWeek: "Average of the last 7 days",
  perKwh: (ct) => `${ct} cents per kWh`,
  until: (time) => `until ${time}`,
  sameWeek: "the same as the 7 days before",
  otherWeek: (eur, less) => `${eur} ${less ? "less" : "more"} than the 7 days before`,
  cheapest: "Cheapest hours to come",
  cheapestSub: "to charge a car, run a machine or heat water",
  inARow: "In a row",
  when: "When",
  ct: "c/kWh",
  perHour: "Price per hour",
  perHourSub: "€/MWh, time in Brussels",
  lastDay: (day) => `The latest prices: ${day}`,
  from: "From",
  keyLow: "cheapest hour",
  keyHigh: "dearest hour",
  keyNow: "now",
  csv: (quarters) => (quarters ? "Prices per quarter-hour (CSV)" : "Prices (CSV)"),
  notYet: (swiss) => `The prices of tomorrow are not here yet. ${swiss ? "The Swiss auction is held in the morning." : "The auction closes at 12:00, and its results usually follow at about 13:00."}`,
  missing: (market) => (
    <>
      The prices of today are not available at the moment, because the source did not deliver them. They appear here once it does. Earlier prices are in the <Link href={market}>Market explorer</Link>.
    </>
  ),
  months: "Month by month",
  month: "Month",
  soFar: "so far",
  average: "Average",
  lowest: "Lowest",
  highest: "Highest",
  negative: "Hours below zero",
  earlier: "Earlier months",
  aboutTitle: "About these prices",
  about: (zone, quarters, market) => (
    <>
      <p>
        Every day{zone.code === "CH" ? "" : " before noon"}, producers and buyers of electricity bid for each {quarters ? "quarter-hour" : "hour"} of the next day. The auction gives one price for the whole zone, which is the price you see here.{quarters && " A price per hour is the average of its four quarters."}
      </p>
      <p>
        With a dynamic tariff you pay this price plus a margin, grid costs and taxes, so your own price is higher, but the cheapest hours are usually the same. With a fixed tariff these prices change nothing on your bill today. A price below zero means that producers pay to deliver.
      </p>
      <p>
        To let devices follow the price, there are <Link href="/learn/guides/home-assistant-electricity-prices">sensors for Home Assistant</Link>.
      </p>
      <p>
        Read on: <Link href="/learn/guides/day-ahead-prices-python">a year of prices in Python, and what a battery could earn</Link>, or <Link href="/learn/guides/price-forecast-python">how to forecast them</Link>. Compare zones in the <Link href={market}>Market explorer</Link>. See <Link href={`/explore/battery?zone=${zone.code}`}>what a battery could have earned here</Link> in the last year.
      </p>
    </>
  ),
  source: "Source",
  embed: "Put these prices on your own website or screen",
  embedText: (path) => (
    <>
      Paste this where the prices should appear. They renew themselves, and nobody needs an account. <a href={path}>See how it looks</a>.
    </>
  ),
  otherZones: "Other zones",
  widget: {
    now: "cents per kWh now",
    average: "average",
    summary: (day, mean, low, lowAt, high, highAt) => `${day}: ${mean} cents per kWh on average, lowest ${low} from ${lowAt}, highest ${high} from ${highAt}`,
    missing: "The prices are not available at the moment.",
    foot: (time) => `Wholesale price at ${time}, before taxes and grid costs.`,
    more: "Every hour on OpenFlux",
  },
};

const nl: PriceTexts = {
  locale: "nl-BE",
  short: (name) => `Stroomprijs ${name}`,
  title: (name) => `Stroomprijs ${name} vandaag en morgen per uur`,
  description: (name) => `De day-aheadprijs van elektriciteit in ${name} voor elk uur van vandaag en morgen, de goedkoopste uren die nog komen, en het gemiddelde van elke maand van de laatste twee jaar.`,
  heading: (name) => `Stroomprijs in ${name}`,
  lead: (today, tomorrow) => `${today}${tomorrow ? ` en ${tomorrow}` : ""}, per uur. Dit zijn groothandelsprijzen, zonder belastingen, netkosten en de marge van een leverancier.`,
  again: "(2e keer)",
  now: "Nu",
  today: "Vandaag",
  tomorrow: "Morgen",
  averageToday: "Gemiddelde vandaag",
  averageTomorrow: "Gemiddelde morgen",
  averageWeek: "Gemiddelde van de laatste 7 dagen",
  perKwh: (ct) => `${ct} cent per kWh`,
  until: (time) => `tot ${time}`,
  sameWeek: "hetzelfde als de 7 dagen ervoor",
  otherWeek: (eur, less) => `${eur} ${less ? "minder" : "meer"} dan de 7 dagen ervoor`,
  cheapest: "Goedkoopste uren die nog komen",
  cheapestSub: "om een auto te laden, een machine te laten draaien of water te verwarmen",
  inARow: "Na elkaar",
  when: "Wanneer",
  ct: "ct/kWh",
  perHour: "Prijs per uur",
  perHourSub: "€/MWh",
  lastDay: (day) => `De laatste prijzen: ${day}`,
  from: "Vanaf",
  keyLow: "goedkoopste uur",
  keyHigh: "duurste uur",
  keyNow: "nu",
  csv: (quarters) => (quarters ? "Prijzen per kwartier (CSV)" : "Prijzen (CSV)"),
  notYet: () => "De prijzen van morgen zijn er nog niet. De veiling sluit om 12:00 en de uitslag volgt meestal rond 13:00.",
  missing: (market) => (
    <>
      De prijzen van vandaag zijn nu niet beschikbaar, omdat de bron ze niet leverde. Ze verschijnen hier zodra dat wel gebeurt. Eerdere prijzen staan in de <Link href={market}>Market explorer</Link> (Engels).
    </>
  ),
  months: "Per maand",
  month: "Maand",
  soFar: "tot nu toe",
  average: "Gemiddelde",
  lowest: "Laagste",
  highest: "Hoogste",
  negative: "Uren onder nul",
  earlier: "Eerdere maanden",
  aboutTitle: "Over deze prijzen",
  about: (zone, quarters, market) => (
    <>
      <p>
        Elke dag voor 12 uur bieden producenten en kopers van elektriciteit op elk {quarters ? "kwartier" : "uur"} van de volgende dag. De veiling geeft één prijs voor het hele land, en die ziet u hier.{quarters && " De prijs van een uur is het gemiddelde van de vier kwartieren."}
      </p>
      <p>
        Met een dynamisch contract betaalt u deze prijs plus een marge, netkosten en belastingen. Uw eigen prijs ligt dus hoger, maar de goedkoopste uren zijn meestal dezelfde. Met een vast contract veranderen deze prijzen vandaag niets aan uw factuur. Een prijs onder nul betekent dat producenten betalen om te leveren. Of een batterij de moeite loont met deze prijzen, leest u bij <Link href={HOME_BATTERY.nl}>wat een thuisbatterij opbrengt</Link>.
      </p>
      <p>
        Verder in het Engels: <Link href="/learn/guides/home-assistant-electricity-prices">deze prijzen in Home Assistant</Link>, <Link href="/learn/guides/day-ahead-prices-python">een jaar prijzen in Python</Link> en zones vergelijken in de <Link href={market}>Market explorer</Link>.
      </p>
    </>
  ),
  source: "Bron",
  outdated: "{source} antwoordt op dit moment niet. OpenFlux kreeg de laatste gegevens op {time}. Nieuwe gegevens verschijnen hier vanzelf zodra de bron terug is.",
  embed: "Zet deze prijzen op uw eigen website of scherm",
  embedText: (path) => (
    <>
      Plak dit waar de prijzen moeten komen. Ze vernieuwen zichzelf en niemand heeft een account nodig. <a href={path}>Bekijk hoe het eruitziet</a>.
    </>
  ),
  otherZones: "Andere landen",
  widget: {
    now: "cent per kWh nu",
    average: "gemiddeld",
    summary: (day, mean, low, lowAt, high, highAt) => `${day}: gemiddeld ${mean} cent per kWh, laagste ${low} vanaf ${lowAt}, hoogste ${high} vanaf ${highAt}`,
    missing: "De prijzen zijn nu niet beschikbaar.",
    foot: (time) => `Groothandelsprijs om ${time}, zonder belastingen en netkosten.`,
    more: "Elk uur op OpenFlux",
  },
};

const de: PriceTexts = {
  locale: "de-DE",
  short: (name) => `Strompreis ${name}`,
  title: (name) => `Strompreis ${name} heute und morgen pro Stunde`,
  description: (name) => `Der Day-Ahead-Börsenstrompreis (${name}) für jede Stunde von heute und morgen, die günstigsten kommenden Stunden und der Durchschnitt jedes Monats der letzten zwei Jahre.`,
  heading: (name) => `Börsenstrompreis ${name}`,
  lead: (today, tomorrow) => `${today}${tomorrow ? ` und ${tomorrow}` : ""}, Stunde für Stunde. Das sind Großhandelspreise, ohne Steuern, Netzentgelte und die Marge eines Anbieters.`,
  again: "(2. Mal)",
  now: "Jetzt",
  today: "Heute",
  tomorrow: "Morgen",
  averageToday: "Durchschnitt heute",
  averageTomorrow: "Durchschnitt morgen",
  averageWeek: "Durchschnitt der letzten 7 Tage",
  perKwh: (ct) => `${ct} Cent pro kWh`,
  until: (time) => `bis ${time} Uhr`,
  sameWeek: "wie in den 7 Tagen davor",
  otherWeek: (eur, less) => `${eur} ${less ? "weniger" : "mehr"} als in den 7 Tagen davor`,
  cheapest: "Günstigste kommende Stunden",
  cheapestSub: "um ein Auto zu laden, eine Maschine laufen zu lassen oder Wasser zu erwärmen",
  inARow: "Am Stück",
  when: "Wann",
  ct: "ct/kWh",
  perHour: "Preis pro Stunde",
  perHourSub: "€/MWh",
  lastDay: (day) => `Die letzten Preise: ${day}`,
  from: "Ab",
  keyLow: "günstigste Stunde",
  keyHigh: "teuerste Stunde",
  keyNow: "jetzt",
  csv: (quarters) => (quarters ? "Preise pro Viertelstunde (CSV)" : "Preise (CSV)"),
  notYet: (swiss) => `Die Preise von morgen sind noch nicht da. ${swiss ? "Die Schweizer Auktion findet am Vormittag statt." : "Die Auktion schließt um 12:00 Uhr, und die Ergebnisse folgen meist gegen 13:00 Uhr."}`,
  missing: (market) => (
    <>
      Die Preise von heute sind im Moment nicht verfügbar, weil die Quelle sie nicht geliefert hat. Sie erscheinen hier, sobald sie da sind. Frühere Preise stehen im <Link href={market}>Market explorer</Link> (Englisch).
    </>
  ),
  months: "Monat für Monat",
  month: "Monat",
  soFar: "bisher",
  average: "Durchschnitt",
  lowest: "Niedrigster",
  highest: "Höchster",
  negative: "Stunden unter null",
  earlier: "Frühere Monate",
  aboutTitle: "Über diese Preise",
  about: (zone, quarters, market) => (
    <>
      <p>
        Jeden Tag{zone.code === "CH" ? "" : " vor 12 Uhr"} bieten Erzeuger und Käufer von Strom für jede {quarters ? "Viertelstunde" : "Stunde"} des nächsten Tages. Die Auktion ergibt einen Preis für die ganze Zone{zone.code === "DE-LU" && ", zu der auch Luxemburg gehört"}, und den sehen Sie hier.{quarters && " Der Preis einer Stunde ist der Durchschnitt ihrer vier Viertelstunden."}
      </p>
      <p>
        Mit einem dynamischen Tarif zahlen Sie diesen Preis plus Marge, Netzentgelte und Steuern. Ihr eigener Preis ist also höher, aber die günstigsten Stunden sind meist dieselben. Mit einem festen Tarif ändern diese Preise heute nichts an Ihrer Rechnung. Ein Preis unter null bedeutet, dass Erzeuger dafür zahlen, dass sie liefern dürfen. Ob sich ein Speicher mit diesen Preisen lohnt, lesen Sie bei <Link href={HOME_BATTERY.de}>was ein Heimspeicher bringt</Link>.
      </p>
      <p>
        Weiter auf Englisch: <Link href="/learn/guides/home-assistant-electricity-prices">diese Preise in Home Assistant</Link>, <Link href="/learn/guides/day-ahead-prices-python">ein Jahr Preise in Python</Link> und Zonen vergleichen im <Link href={market}>Market explorer</Link>.
      </p>
    </>
  ),
  source: "Quelle",
  outdated: "{source} antwortet im Moment nicht. OpenFlux hat zuletzt Daten erhalten am {time}. Neue Daten erscheinen hier von selbst, sobald die Quelle wieder da ist.",
  embed: "Diese Preise auf der eigenen Website oder dem eigenen Bildschirm zeigen",
  embedText: (path) => (
    <>
      Fügen Sie dies dort ein, wo die Preise erscheinen sollen. Sie erneuern sich selbst, und niemand braucht ein Konto. <a href={path}>So sieht es aus</a>.
    </>
  ),
  otherZones: "Andere Länder",
  widget: {
    now: "Cent pro kWh jetzt",
    average: "Durchschnitt",
    summary: (day, mean, low, lowAt, high, highAt) => `${day}: im Durchschnitt ${mean} Cent pro kWh, am niedrigsten ${low} ab ${lowAt}, am höchsten ${high} ab ${highAt}`,
    missing: "Die Preise sind im Moment nicht verfügbar.",
    foot: (time) => `Großhandelspreis um ${time} Uhr, ohne Steuern und Netzentgelte.`,
    more: "Jede Stunde auf OpenFlux",
  },
};

/** Its countries (France, Belgique, Suisse) all go with "en". */
const fr: PriceTexts = {
  locale: "fr-FR",
  short: (name) => `Prix de l’électricité ${name}`,
  title: (name) => `Prix de l’électricité ${name} : aujourd’hui et demain`,
  description: (name) => `Le prix de gros de l’électricité (day-ahead) en ${name} pour chaque heure d’aujourd’hui et de demain, les heures les moins chères à venir et la moyenne de chaque mois des deux dernières années.`,
  heading: (name) => `Prix de l’électricité en ${name}`,
  lead: (today, tomorrow) => `${today}${tomorrow ? ` et ${tomorrow}` : ""}, heure par heure. Ce sont des prix de gros, hors taxes, frais de réseau et marge du fournisseur.`,
  again: "(2e fois)",
  now: "Maintenant",
  today: "Aujourd’hui",
  tomorrow: "Demain",
  averageToday: "Moyenne aujourd’hui",
  averageTomorrow: "Moyenne demain",
  averageWeek: "Moyenne des 7 derniers jours",
  perKwh: (ct) => `${ct} centimes par kWh`,
  until: (time) => `jusqu’à ${time}`,
  sameWeek: "comme les 7 jours précédents",
  otherWeek: (eur, less) => `${eur} de ${less ? "moins" : "plus"} que les 7 jours précédents`,
  cheapest: "Heures les moins chères à venir",
  cheapestSub: "pour charger une voiture, lancer une machine ou chauffer de l’eau",
  inARow: "D’affilée",
  when: "Quand",
  ct: "ct/kWh",
  perHour: "Prix par heure",
  perHourSub: "€/MWh",
  lastDay: (day) => `Les derniers prix : ${day}`,
  from: "À partir de",
  keyLow: "heure la moins chère",
  keyHigh: "heure la plus chère",
  keyNow: "maintenant",
  csv: (quarters) => (quarters ? "Prix par quart d’heure (CSV)" : "Prix (CSV)"),
  notYet: (swiss) => `Les prix de demain ne sont pas encore là. ${swiss ? "L’enchère suisse a lieu le matin." : "L’enchère ferme à 12:00 et ses résultats suivent en général vers 13:00."}`,
  missing: (market) => (
    <>
      Les prix d’aujourd’hui ne sont pas disponibles pour le moment, car la source ne les a pas fournis. Ils apparaîtront ici dès qu’ils arrivent. Les prix antérieurs sont dans le <Link href={market}>Market explorer</Link> (en anglais).
    </>
  ),
  months: "Mois par mois",
  month: "Mois",
  soFar: "jusqu’ici",
  average: "Moyenne",
  lowest: "Minimum",
  highest: "Maximum",
  negative: "Heures sous zéro",
  earlier: "Mois précédents",
  aboutTitle: "À propos de ces prix",
  about: (zone, quarters, market) => (
    <>
      <p>
        Chaque jour{zone.code === "CH" ? "" : " avant midi"}, producteurs et acheteurs d’électricité font des offres pour chaque {quarters ? "quart d’heure" : "heure"} du lendemain. L’enchère donne un seul prix pour tout le pays, celui que vous voyez ici.{quarters && " Le prix d’une heure est la moyenne de ses quatre quarts d’heure."}
      </p>
      <p>
        Avec un contrat dynamique, vous payez ce prix plus une marge, les frais de réseau et les taxes. Votre prix est donc plus élevé, mais les heures les moins chères sont en général les mêmes. Avec un contrat à prix fixe, ces prix ne changent rien à votre facture aujourd’hui. Un prix sous zéro signifie que les producteurs paient pour livrer. Pour savoir si une batterie vaut la peine avec ces prix, voyez <Link href={HOME_BATTERY.fr}>ce que rapporte une batterie domestique</Link>.
      </p>
      <p>
        Pour aller plus loin, en anglais : <Link href="/learn/guides/home-assistant-electricity-prices">ces prix dans Home Assistant</Link>, <Link href="/learn/guides/day-ahead-prices-python">une année de prix en Python</Link>, et la comparaison des zones dans le <Link href={market}>Market explorer</Link>.
      </p>
    </>
  ),
  source: "Source",
  outdated: "{source} ne répond pas pour le moment. OpenFlux a reçu ses dernières données le {time}. Les nouvelles données apparaîtront ici dès le retour de la source.",
  embed: "Afficher ces prix sur votre site ou votre écran",
  embedText: (path) => (
    <>
      Collez ceci à l’endroit où les prix doivent apparaître. Ils se renouvellent d’eux-mêmes et personne n’a besoin de compte. <a href={path}>Voir le résultat</a>.
    </>
  ),
  otherZones: "Autres pays",
  widget: {
    now: "centimes par kWh maintenant",
    average: "moyenne",
    summary: (day, mean, low, lowAt, high, highAt) => `${day} : ${mean} centimes par kWh en moyenne, minimum ${low} à partir de ${lowAt}, maximum ${high} à partir de ${highAt}`,
    missing: "Les prix ne sont pas disponibles pour le moment.",
    foot: (time) => `Prix de gros à ${time}, hors taxes et frais de réseau.`,
    more: "Chaque heure sur OpenFlux",
  },
};

export const PRICE_TEXTS: Record<PriceLang, PriceTexts> = { en, nl, de, fr };
