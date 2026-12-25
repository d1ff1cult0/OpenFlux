import { ImageResponse } from "next/og";
import { connection } from "next/server";
import { zoneOfPath } from "@/platform/catalog";
import { addDays, dayOf } from "@/platform/dayPrices";
import { dayPrices } from "@/platform/zonePrices";
import { dayName, euro } from "../format";

/** The preview of a shared link: the prices of the latest day, with its date, as a preview is kept for long. */

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "Electricity price of every hour of the day";

const INK = "#16202a";
const HEIGHT = 240;

export default async function Preview({ params }: { params: Promise<{ zone: string }> }) {
  const zone = zoneOfPath((await params).zone);
  if (!zone) return new Response("Zone not found", { status: 404 });
  await connection();
  const today = dayOf(new Date().getTime());
  const days = await Promise.all([addDays(today, 1), today].map(async (day) => ({ day, summary: (await dayPrices(zone, day)).summary })));
  const shown = days.find((d) => d.summary);
  const s = shown?.summary;
  const low = Math.min(0, s?.cheapest.price ?? 0);
  const px = (v: number) => (HEIGHT * v) / (Math.max(0, s?.dearest.price ?? 0) - low || 1);
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: INK, color: "#fff", padding: "48px 64px" }}>
        <div style={{ fontSize: 30, borderLeft: "8px solid #e8b100", paddingLeft: 16 }}>OpenFlux</div>
        <div style={{ fontSize: 54, marginTop: 28 }}>{`Electricity price ${zone.name}`}</div>
        <div style={{ fontSize: 28, color: "#c5cdd4", marginTop: 12 }}>
          {s && shown ? `${dayName(shown.day)}: ${euro(s.mean)} €/MWh on average, cheapest from ${s.cheapest.label}` : "Every hour of today and tomorrow, and the cheapest hours to come"}
        </div>
        {s && (
          <div style={{ display: "flex", flexDirection: "column", marginTop: "auto" }}>
            <div style={{ display: "flex", height: HEIGHT }}>
              {s.hours.map((h) => (
                <div key={h.t} style={{ display: "flex", flex: 1, marginRight: 8, position: "relative" }}>
                  <div
                    style={{
                      position: "absolute",
                      left: 0,
                      right: 0,
                      bottom: px(Math.min(0, h.price) - low),
                      height: Math.max(2, px(Math.abs(h.price))),
                      borderRadius: 3,
                      background: h === s.cheapest ? "#4fc3b8" : h === s.dearest ? "#e8854f" : "#7f95a3",
                    }}
                  />
                </div>
              ))}
            </div>
            <div style={{ display: "flex", marginTop: 10, fontSize: 22, color: "#c5cdd4" }}>
              {s.hours.map((h, i) => (
                <div key={h.t} style={{ display: "flex", flex: 1, marginRight: 8 }}>{i % 3 ? "" : h.label.slice(0, 2)}</div>
              ))}
            </div>
          </div>
        )}
      </div>
    ),
    size,
  );
}
