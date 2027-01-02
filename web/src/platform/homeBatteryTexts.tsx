/** The words of the pages on a battery at home, in the languages of the price pages. */
import type { ReactNode } from "react";
import type { Local } from "./priceLang";

export interface HomeBatteryTexts {
  title: string;
  description: string;
  lead: (period: string) => string;
  fee: string;
  grid: string;
  use: string;
  best: string;
  repeated: string;
  /** What the table of a zone says, from its row for `fee` cents per kWh. */
  sentence: (fee: string, grid: string, use: string) => string;
  working: string;
  /** When the store has no year of prices. */
  none: string;
  per: string;
  hourly: string;
  source: string;
  about: (tool: (text: string) => ReactNode, prices: (text: string) => ReactNode) => ReactNode;
}

export const HOME_BATTERY_TEXTS: Record<Local, HomeBatteryTexts> = {
  nl: {
    title: "Thuisbatterij met dynamisch contract: wat levert het op?",
    description: "Wat een thuisbatterij van 5 kW en 10 kWh hoogstens kon verdienen met de stroomprijzen van het laatste jaar in België en Nederland, met belastingen en netkosten erbij.",
    lead: (period) => `Een batterij laadt als stroom goedkoop is en levert als hij duur is. Dit is het meeste dat een batterij van 5 kW en 10 kWh daarmee kon verdienen met de echte prijzen van ${period}.`,
    fee: "Belastingen en netkosten",
    grid: "Alles terug naar het net",
    use: "Alles zelf verbruikt",
    best: "hoogstens",
    repeated: "schema van gisteren",
    sentence: (fee, grid, use) => `Met ${fee} ct/kWh aan belastingen en netkosten: hoogstens ${grid} per jaar als alles terug naar het net gaat, en ${use} als u alles zelf verbruikt.`,
    working: "De bedragen worden berekend…",
    none: "Er is nog geen jaar met prijzen om mee te rekenen. Kom later terug.",
    per: "per jaar, voor 5 kW en 10 kWh",
    hourly: "",
    source: "Bron van de prijzen",
    about: (tool, prices) => (
      <>
        <h2>Wat de kolommen betekenen</h2>
        <p>
          <strong>Belastingen en netkosten</strong> betaalt u op elke kWh die de batterij koopt, boven op de prijs van de beurs. Hoeveel dat is, staat op uw factuur: tel alles op wat u per kWh betaalt, behalve de energieprijs zelf, en laat vaste bedragen weg.
        </p>
        <p>
          <strong>Alles terug naar het net:</strong> u krijgt enkel de beursprijs, zonder de belastingen en netkosten die u bij het laden betaalde. <strong>Alles zelf verbruikt:</strong> elke kWh uit de batterij hoeft u niet te kopen, dus u spaart ook de belastingen en netkosten uit. Dat kan alleen als uw huis op dat moment genoeg verbruikt. De meeste huizen zitten ertussenin.
        </p>
        <p>
          <strong>Hoogstens</strong> is met kennis van alle prijzen van de dag, kwartier per kwartier. <strong>Schema van gisteren</strong> herhaalt gewoon wat de dag ervoor het beste was, zonder één prijs te kennen. Een slimme sturing kent de prijzen van morgen vanaf ongeveer 13 uur en kan dus dicht bij het hoogste bedrag komen.
        </p>
        <h2>Wat er niet in zit</h2>
        <p>
          De prijs van de batterij, slijtage, btw op de beursprijs, de marge van uw leverancier en een capaciteitstarief. Ook niet: wat u bespaart door zonnestroom van overdag te bewaren voor de avond. Dat hangt af van uw panelen en uw verbruik. Vergelijk het bedrag per jaar met de prijs van een batterij, gedeeld door de jaren dat ze meegaat.
        </p>
        <h2>Zelf rekenen</h2>
        <p>
          Kies een andere batterij, een ander rendement of een ander land in het {tool("rekenprogramma")} (in het Engels). Daar ziet u ook per dag wanneer de batterij laadt en levert. De {prices("stroomprijzen van vandaag en morgen")} staan op een eigen pagina.
        </p>
        <p>De batterij verliest 15 % tussen laden en leveren, en begint en eindigt elke dag leeg. De berekening is exact en de broncode is open. Dit is geen advies om te kopen of niet te kopen.</p>
      </>
    ),
  },
  de: {
    title: "Heimspeicher mit dynamischem Stromtarif: Was bringt er?",
    description: "Was ein Heimspeicher mit 5 kW und 10 kWh mit den Strompreisen des letzten Jahres in Deutschland, Österreich und der Schweiz höchstens verdienen konnte, mit Steuern und Netzentgelten.",
    lead: (period) => `Ein Speicher lädt, wenn Strom billig ist, und liefert, wenn er teuer ist. So viel konnte ein Speicher mit 5 kW und 10 kWh damit höchstens verdienen, mit den echten Preisen von ${period}.`,
    fee: "Steuern und Netzentgelte",
    grid: "Alles zurück ins Netz",
    use: "Alles selbst verbraucht",
    best: "höchstens",
    repeated: "Fahrplan von gestern",
    sentence: (fee, grid, use) => `Mit ${fee} ct/kWh an Steuern und Netzentgelten: höchstens ${grid} im Jahr, wenn alles zurück ins Netz geht, und ${use}, wenn Sie alles selbst verbrauchen.`,
    working: "Die Beträge werden berechnet…",
    none: "Es gibt noch kein Jahr mit Preisen, mit dem sich rechnen lässt. Schauen Sie später wieder vorbei.",
    per: "pro Jahr, für 5 kW und 10 kWh",
    hourly: "Die Preise für die Schweiz gelten je Stunde, die anderen je Viertelstunde. Beträge in Euro.",
    source: "Quelle der Preise",
    about: (tool, prices) => (
      <>
        <h2>Was die Spalten bedeuten</h2>
        <p>
          <strong>Steuern und Netzentgelte</strong> zahlen Sie für jede kWh, die der Speicher kauft, zusätzlich zum Börsenpreis. Wie viel das ist, steht auf Ihrer Rechnung: Zählen Sie alles zusammen, was Sie pro kWh zahlen, außer dem Energiepreis selbst. Feste Beträge zählen nicht mit.
        </p>
        <p>
          <strong>Alles zurück ins Netz:</strong> Sie bekommen nur den Börsenpreis, ohne die Steuern und Netzentgelte, die Sie beim Laden gezahlt haben. Ob das Einspeisen von Netzstrom erlaubt und vergütet ist, hängt von Ihrem Land und Vertrag ab. <strong>Alles selbst verbraucht:</strong> Jede kWh aus dem Speicher müssen Sie nicht kaufen, also sparen Sie auch Steuern und Netzentgelte. Das geht nur, wenn Ihr Haus in diesem Moment genug verbraucht. Die meisten Häuser liegen dazwischen.
        </p>
        <p>
          <strong>Höchstens</strong> gilt mit Kenntnis aller Preise des Tages. <strong>Fahrplan von gestern</strong> wiederholt einfach, was am Tag davor am besten war, ohne einen einzigen Preis zu kennen. Eine gute Steuerung kennt die Preise von morgen ab etwa 13 Uhr und kann dem höchsten Betrag deshalb nahe kommen.
        </p>
        <h2>Was nicht enthalten ist</h2>
        <p>
          Der Preis des Speichers, der Verschleiß, die Mehrwertsteuer auf den Börsenpreis und die Marge Ihres Anbieters. Auch nicht: was Sie sparen, wenn Sie Solarstrom vom Mittag für den Abend aufheben. Das hängt von Ihrer Anlage und Ihrem Verbrauch ab. Vergleichen Sie den Betrag pro Jahr mit dem Preis eines Speichers, geteilt durch die Jahre, die er hält.
        </p>
        <h2>Selbst rechnen</h2>
        <p>
          Einen anderen Speicher, einen anderen Wirkungsgrad oder ein anderes Land wählen Sie im {tool("Rechner")} (auf Englisch). Dort sehen Sie auch für jeden Tag, wann der Speicher lädt und liefert. Die {prices("Strompreise von heute und morgen")} haben eine eigene Seite.
        </p>
        <p>Der Speicher verliert 15 % zwischen Laden und Liefern und ist am Anfang und am Ende jedes Tages leer. Die Rechnung ist exakt und der Quelltext offen. Das ist keine Kaufberatung.</p>
      </>
    ),
  },
  fr: {
    title: "Batterie domestique et tarif dynamique : quel gain ?",
    description: "Ce qu’une batterie domestique de 5 kW et 10 kWh pouvait gagner au plus avec les prix de l’électricité de la dernière année en France, en Belgique et en Suisse, taxes et réseau compris.",
    lead: (period) => `Une batterie se charge quand l’électricité est bon marché et la restitue quand elle est chère. Voici le maximum qu’une batterie de 5 kW et 10 kWh pouvait en tirer, avec les vrais prix de ${period}.`,
    fee: "Taxes et frais de réseau",
    grid: "Tout renvoyé au réseau",
    use: "Tout consommé chez soi",
    best: "au plus",
    repeated: "programme de la veille",
    sentence: (fee, grid, use) => `Avec ${fee} ct/kWh de taxes et de frais de réseau : au plus ${grid} par an si tout retourne au réseau, et ${use} si vous consommez tout chez vous.`,
    working: "Calcul des montants…",
    none: "Il n’y a pas encore une année de prix pour ce calcul. Revenez plus tard.",
    per: "par an, pour 5 kW et 10 kWh",
    hourly: "Les prix de la Suisse valent pour une heure, les autres pour un quart d’heure. Montants en euros.",
    source: "Source des prix",
    about: (tool, prices) => (
      <>
        <h2>Ce que disent les colonnes</h2>
        <p>
          <strong>Les taxes et frais de réseau</strong> s’ajoutent au prix de la bourse pour chaque kWh que la batterie achète. Leur montant est sur votre facture : additionnez tout ce que vous payez par kWh, sauf le prix de l’énergie elle-même. Les montants fixes ne comptent pas.
        </p>
        <p>
          <strong>Tout renvoyé au réseau :</strong> vous recevez seulement le prix de la bourse, sans les taxes et frais payés à la charge. Le droit d’injecter de l’électricité venue du réseau dépend de votre pays et de votre contrat. <strong>Tout consommé chez soi :</strong> chaque kWh de la batterie est un kWh que vous n’achetez pas, et vous économisez donc aussi les taxes et frais. Il faut pour cela que la maison consomme assez à ce moment. La plupart des maisons sont entre les deux.
        </p>
        <p>
          <strong>Au plus</strong> suppose que tous les prix du jour sont connus. <strong>Programme de la veille</strong> répète simplement ce qui était le mieux le jour précédent, sans connaître un seul prix. Une bonne commande connaît les prix du lendemain vers 13 heures et peut donc s’approcher du maximum.
        </p>
        <h2>Ce qui n’est pas compté</h2>
        <p>
          Le prix de la batterie, son usure, la TVA sur le prix de la bourse et la marge de votre fournisseur. Ni ce que vous économisez en gardant l’électricité solaire de midi pour le soir, qui dépend de vos panneaux et de votre consommation. Comparez le montant par an avec le prix d’une batterie, divisé par les années qu’elle dure.
        </p>
        <h2>Calculer vous-même</h2>
        <p>
          Choisissez une autre batterie, un autre rendement ou un autre pays dans le {tool("calculateur")} (en anglais). Il montre aussi, pour chaque jour, quand la batterie se charge et se décharge. Les {prices("prix d’aujourd’hui et de demain")} ont leur propre page.
        </p>
        <p>La batterie perd 15 % entre la charge et la décharge, et commence et finit chaque journée vide. Le calcul est exact et le code est ouvert. Ceci n’est pas un conseil d’achat.</p>
      </>
    ),
  },
};
