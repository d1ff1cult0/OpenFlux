import type { Provenance } from "@/platform/types";

/** Fonts a reader's computer is likely to have; the site's own are not in the file. */
const FONTS = "Arial, Helvetica, sans-serif";
/** Labels may stick out a little above the drawing area. */
const TOP = 8;
const CREDIT_LINE = 14;
/** Rough width of a character of the credit at 10 px, to break lines without a canvas. */
const CREDIT_CHARACTER = 5;

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The credit line of a figure: where its data comes from, and what made it. */
export function creditText(provenance?: Provenance[] | string): string {
  const sources =
    typeof provenance === "string" ? [provenance] : [...new Set((provenance ?? []).map((p) => p.license.attribution))];
  const made = "Figure: OpenFlux, openflux.eu";
  return sources.length ? `Data: ${sources.join("; ")}. ${made}` : made;
}

function wrap(text: string, characters: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(" ")) {
    const last = lines.at(-1);
    if (last !== undefined && last.length + 1 + word.length <= characters) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/** Puts a chart rendered as SVG on white, with its description and the credit below it. */
export function finishSvg(svg: string, width: number, height: number, description: string, credit: string): { svg: string; height: number } {
  const lines = wrap(credit, Math.max(20, Math.floor((width - 16) / CREDIT_CHARACTER)));
  const total = TOP + height + 6 + lines.length * CREDIT_LINE;
  const start = svg.indexOf("<svg");
  const body = svg.slice(svg.indexOf(">", start) + 1, svg.lastIndexOf("</svg>"));
  const text = lines
    .map((line, i) => `<text x="8" y="${TOP + height + 12 + i * CREDIT_LINE}" font-size="10" fill="#5b6772">${escape(line)}</text>`)
    .join("");
  const fonts = (s: string) => s.replace(/font-family:[^;"]*/g, `font-family:${FONTS}`).replace(/font-family="[^"]*"/g, `font-family="${FONTS}"`);
  return {
    height: total,
    svg:
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${total}" ` +
      `viewBox="0 0 ${width} ${total}" font-family="${FONTS}"><title>${escape(description)}</title>` +
      `<rect width="${width}" height="${total}" fill="#fff"/><g transform="translate(0 ${TOP})">${fonts(body)}</g>${text}</svg>`,
  };
}

/** Draws an SVG document into a PNG with `scale` pixels per unit. */
export async function svgToPng(svg: string, width: number, height: number, scale = 3): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("no image"))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}
