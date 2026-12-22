/** Curtailment of a wind and a solar plant that share a connection with a different limit in every hour. */

export interface Hours {
  start: string;
  /** Room for generation in every hour (MW). */
  room_mw: number[];
  /** Production per MW installed, from 0 to 1. */
  wind: number[];
  sun: number[];
}

export interface Year {
  possibleGWh: number;
  deliveredGWh: number;
  /** Part of the possible energy that is not delivered, from 0 to 1. */
  lost: number;
  hoursCurtailed: number;
}

export const WEEK = 168;

/** What the plants could produce in one hour (MW). */
export const possibleAt = (h: Hours, i: number, windMw: number, solarMw: number) => windMw * h.wind[i] + solarMw * h.sun[i];

export function yearOf(h: Hours, windMw: number, solarMw: number): Year {
  let possible = 0;
  let delivered = 0;
  let hoursCurtailed = 0;
  h.room_mw.forEach((room, i) => {
    const p = possibleAt(h, i, windMw, solarMw);
    possible += p;
    delivered += Math.min(p, room);
    if (p > room + 1e-6) hoursCurtailed++;
  });
  return { possibleGWh: possible / 1000, deliveredGWh: delivered / 1000, lost: possible ? 1 - delivered / possible : 0, hoursCurtailed };
}

/** The whole week (counted from 0) in which the most energy is curtailed; the first of equals. */
export function worstWeek(h: Hours, windMw: number, solarMw: number): number {
  const lost = new Array<number>(Math.floor(h.room_mw.length / WEEK)).fill(0);
  h.room_mw.forEach((room, i) => {
    const week = Math.floor(i / WEEK);
    if (week < lost.length) lost[week] += Math.max(0, possibleAt(h, i, windMw, solarMw) - room);
  });
  return lost.indexOf(Math.max(...lost));
}

/** "4 Jan" for the day that starts `hour` hours after the first one. */
export function dayLabel(start: string, hour: number): string {
  const date = new Date(`${start}T00:00:00Z`);
  date.setUTCHours(hour);
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}
