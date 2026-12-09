// Builds public/geo/europe.json from Natural Earth 1:50m admin-0 countries
// (public domain) as packaged by world-atlas (ISC). Keeps European countries
// only and rounds coordinates to 0.01° to keep the file small.
import fs from "node:fs";
import { createRequire } from "node:module";
import { feature } from "topojson-client";

const require = createRequire(import.meta.url);
const topo = require("world-atlas/countries-50m.json");
const all = feature(topo, topo.objects.countries);

// ISO 3166-1 numeric codes of the countries drawn on the European map.
const EUROPE = new Set([
  "008", "020", "040", "056", "070", "100", "112", "191", "196", "203", "208", "233", "246", "250",
  "276", "300", "348", "352", "372", "380", "383", "428", "438", "440", "442", "470", "492", "498",
  "499", "528", "578", "616", "620", "642", "643", "674", "688", "703", "705", "724", "752", "756",
  "792", "804", "807", "826",
]);

const round = (c) => (typeof c[0] === "number" ? [Math.round(c[0] * 100) / 100, Math.round(c[1] * 100) / 100] : c.map(round));
// Clip far-away territories (French Guiana, Svalbard, Russia east of 45°E…).
const inside = (ring) => ring.some(([x, y]) => x > -25 && x < 45 && y > 34 && y < 72);

const features = all.features
  .filter((f) => EUROPE.has(String(f.id).padStart(3, "0")))
  .map((f) => {
    const g = f.geometry;
    const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
    const kept = polys.filter((p) => inside(p[0])).map(round);
    return {
      type: "Feature",
      id: String(f.id).padStart(3, "0"),
      properties: { name: f.properties.name, iso: String(f.id).padStart(3, "0") },
      geometry: { type: "MultiPolygon", coordinates: kept },
    };
  })
  .filter((f) => f.geometry.coordinates.length > 0);

fs.writeFileSync(
  new URL("../public/geo/europe.json", import.meta.url),
  JSON.stringify({ type: "FeatureCollection", source: "Natural Earth 1:50m (public domain) via world-atlas (ISC)", features }),
);
console.log(`wrote ${features.length} countries`);
