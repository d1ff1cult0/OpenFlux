/**
 * Data-source registry: one entry per (provider, dataset). This is the single
 * place where licence, redistribution and attribution facts are recorded.
 * Software licence (Apache-2.0) and data licences are separate matters.
 *
 * "redistribution" describes what OpenFlux may do in its default public mode:
 *  - allowed:     openly licensed; served with attribution
 *  - restricted:  not served publicly (withheld server-side); private mode only
 *  - unknown:     treated as restricted until verified
 *
 * Entries marked `verify` must be re-checked against the provider's current
 * terms before relying on them. This is not legal advice.
 */
export type Redistribution = "allowed" | "restricted" | "unknown";
export type Integration = "integrated" | "integrated-withheld" | "not-integrated";

export interface SourceEntry {
  id: string;
  provider: string;
  dataset: string;
  access: string;
  licence: string;
  licenceUrl?: string;
  redistribution: Redistribution;
  attribution: string;
  update: string;
  integration: Integration;
  notes?: string;
  verify?: boolean;
}

export const REGISTRY: SourceEntry[] = [
  {
    id: "energy-charts-prices",
    provider: "Bundesnetzagentur | SMARD.de, via Energy-Charts (Fraunhofer ISE)",
    dataset: "Day-ahead prices for AT, BE, CH, CZ, DE-LU, DK1, DK2, FR, HU, IT-North, NL, NO2, PL, SE4, SI",
    access: "Energy-Charts API v2 (api.energy-charts.info), REST/JSON",
    licence: "CC BY 4.0 (stated per API response)",
    licenceUrl: "https://creativecommons.org/licenses/by/4.0/",
    redistribution: "allowed",
    attribution: "Bundesnetzagentur | SMARD.de",
    update: "Daily after the day-ahead auction (~13:00 CET); 15-minute resolution",
    integration: "integrated",
    notes: "Energy-Charts marks prices of all other zones as 'private and internal use only'; OpenFlux does not request those zones, and the licence of every response is re-classified at runtime.",
  },
  {
    id: "smard-generation",
    provider: "Bundesnetzagentur | SMARD.de",
    dataset: "Generation by type and load of Germany and Austria, used while Energy-Charts does not answer",
    access: "Chart data files of www.smard.de, JSON per series and week",
    licence: "CC BY 4.0 (stated on www.smard.de/en/datennutzung)",
    licenceUrl: "https://www.smard.de/en/datennutzung",
    redistribution: "allowed",
    attribution: "Bundesnetzagentur | SMARD.de",
    update: "Several times a day; 15-minute resolution",
    integration: "integrated",
    notes: "Fewer types than Energy-Charts: waste, oil and coal gas are part of Others.",
  },
  {
    id: "smard-prices",
    provider: "Bundesnetzagentur | SMARD.de",
    dataset: "Day-ahead prices of the same zones, used while Energy-Charts does not answer",
    access: "Chart data files of www.smard.de, JSON per series and week",
    licence: "CC BY 4.0 (stated on www.smard.de/en/datennutzung)",
    licenceUrl: "https://www.smard.de/en/datennutzung",
    redistribution: "allowed",
    attribution: "Bundesnetzagentur | SMARD.de",
    update: "Daily after the day-ahead auction; 15-minute resolution",
    integration: "integrated",
    verify: true,
    notes: "SMARD says that the licensing of wholesale prices is under examination (HEDWIG proceedings). OpenFlux reads the statement every day and stops using these files as soon as its wording differs from the one checked on 25 December 2026.",
  },
  {
    id: "energy-charts-power",
    provider: "Energy-Charts (Fraunhofer ISE)",
    dataset: "Public net electricity generation by source, load, cross-border physical flows",
    access: "Energy-Charts API v2, REST/JSON",
    licence: "CC BY 4.0 (stated per API response)",
    licenceUrl: "https://creativecommons.org/licenses/by/4.0/",
    redistribution: "allowed",
    attribution: "Energy-Charts.info",
    update: "Near real time to hourly; history back several years",
    integration: "integrated",
    notes: "If a response states a different licence it is classified accordingly and withheld if not open.",
  },
  {
    id: "entsoe-day-ahead-prices",
    provider: "ENTSO-E Transparency Platform (data owned by NEMOs, e.g. EPEX SPOT, Nord Pool)",
    dataset: "Day-ahead prices (article 12.1.d, document type A44)",
    access: "ENTSO-E RESTful API (security token required)",
    licence: "Not on ENTSO-E's list of data available for free re-use; NEMO terms apply",
    redistribution: "restricted",
    attribution: "ENTSO-E Transparency Platform",
    update: "Daily",
    integration: "integrated-withheld",
    notes: "Fetched only for private-mode use; in public mode the server withholds it and shows a notice.",
    verify: true,
  },
  {
    id: "entsoe-other",
    provider: "ENTSO-E Transparency Platform",
    dataset: "Actual total load (A65) and other document types",
    access: "ENTSO-E RESTful API (security token required)",
    licence: "CC BY 4.0 only for data types on ENTSO-E's list of data available for free re-use",
    licenceUrl: "https://transparency.entsoe.eu/",
    redistribution: "unknown",
    attribution: "ENTSO-E Transparency Platform",
    update: "Hourly to daily",
    integration: "integrated-withheld",
    notes: "OpenFlux's free re-use allowlist is empty until each document type has been checked against the current list.",
    verify: true,
  },
  {
    id: "open-meteo",
    provider: "Open-Meteo.com (data from national weather services)",
    dataset: "Hourly temperature, wind speed at 100 m, shortwave radiation (model output)",
    access: "Open-Meteo forecast API, REST/JSON",
    licence: "CC BY 4.0",
    licenceUrl: "https://open-meteo.com/en/license",
    redistribution: "allowed",
    attribution: "Weather data by Open-Meteo.com",
    update: "Hourly model runs",
    integration: "integrated",
    notes: "The free API tier is for non-commercial use; commercial deployments need an Open-Meteo API subscription. Also offered through the OpenFlux API (/api/v1/weather) with attribution and link, from one cached window per location.",
    verify: true,
  },
  {
    id: "pglib",
    provider: "IEEE PES Power Grid Library (PGLib-OPF v23.07)",
    dataset: "Benchmark network cases (MATPOWER format)",
    access: "Vendored in validation/cases/pglib at a pinned commit",
    licence: "CC BY 4.0",
    licenceUrl: "https://github.com/power-grid-lib/pglib-opf",
    redistribution: "allowed",
    attribution: "IEEE PES PGLib-OPF",
    update: "Pinned version",
    integration: "integrated",
  },
  {
    id: "natural-earth",
    provider: "Natural Earth, via world-atlas",
    dataset: "Country boundaries 1:50m",
    access: "npm package world-atlas, converted at build time",
    licence: "Public domain (Natural Earth); world-atlas packaging ISC",
    redistribution: "allowed",
    attribution: "Natural Earth",
    update: "Static",
    integration: "integrated",
  },
  {
    id: "ipcc-ar5",
    provider: "IPCC AR5 WG III, Annex III",
    dataset: "Life-cycle emission factors (medians) by technology",
    access: "Values cited in code (catalog.ts)",
    licence: "Cited facts with attribution",
    redistribution: "allowed",
    attribution: "IPCC (2014), AR5 WG III Annex III, Table A.III.2",
    update: "Static",
    integration: "integrated",
  },
  {
    id: "elia",
    provider: "Elia (Belgian TSO)",
    dataset: "Belgian generation by type, load and physical flows over the borders, for when Energy-Charts does not answer",
    access: "Elia Open Data (opendata.elia.be), datasets ods201, ods001 and ods026, REST/JSON",
    licence: "CC BY 4.0 (stated on opendata.elia.be/pages/licence)",
    licenceUrl: "https://opendata.elia.be/pages/licence/",
    redistribution: "allowed",
    attribution: "Elia, opendata.elia.be",
    update: "Daily, for the day before; 15-minute resolution",
    integration: "not-integrated",
    verify: true,
    notes: "The connector is ready but switched off until the maintainer has checked the licence. When on, OpenFlux reads the licence page every day and does not use the data without the statement of CC BY 4.0.",
  },
  {
    id: "energinet-prices",
    provider: "Energinet, Energi Data Service (Denmark)",
    dataset: "Day-ahead prices of DK1, DK2, DE, NO2, SE3 and SE4",
    access: "api.energidataservice.dk, REST/JSON",
    licence: "No open licence: the terms exclude Day-Ahead Prices and Elspot Prices from CC BY 4.0, which holds for most other datasets there",
    licenceUrl: "https://www.energidataservice.dk/terms-and-conditions",
    redistribution: "restricted",
    attribution: "Energinet (www.energidataservice.dk)",
    update: "Daily after the day-ahead auction; 15-minute resolution",
    integration: "not-integrated",
    notes: "Terms read on 2 January 2027. Everyone can download the prices, which does not mean that others may publish them.",
  },
  {
    id: "epex",
    provider: "EPEX SPOT",
    dataset: "Market results",
    access: "Commercial data products",
    licence: "Proprietary",
    redistribution: "restricted",
    attribution: "EPEX SPOT",
    update: "Daily / continuous",
    integration: "not-integrated",
    notes: "Not integrated: requires a licence for redistribution.",
  },
  {
    id: "electricity-maps",
    provider: "Electricity Maps",
    dataset: "Carbon intensity and mix",
    access: "Commercial API; some aggregated datasets openly licensed",
    licence: "To be verified per product",
    redistribution: "unknown",
    attribution: "Electricity Maps",
    update: "Hourly",
    integration: "not-integrated",
    notes: "OpenFlux computes its own carbon-intensity estimate from open generation data instead.",
    verify: true,
  },
];
