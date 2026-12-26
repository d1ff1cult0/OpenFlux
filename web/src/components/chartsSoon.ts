import { loadEcharts } from "./loadEcharts";

// For a page that always draws charts: the library arrives while the page starts and fetches its data.
if (typeof window !== "undefined") loadEcharts().catch(() => {});
