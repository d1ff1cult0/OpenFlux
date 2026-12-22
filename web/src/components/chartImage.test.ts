import { describe, expect, it } from "vitest";
import { creditText, finishSvg } from "./chartImage";
import type { Provenance } from "@/platform/types";

const source = (attribution: string) => ({ license: { attribution } }) as unknown as Provenance;

describe("figure export", () => {
  it("names every data source once", () => {
    expect(creditText([source("A (CC BY 4.0)"), source("A (CC BY 4.0)"), source("B")])).toBe(
      "Data: A (CC BY 4.0); B. Figure: OpenFlux, openflux.eu",
    );
    expect(creditText()).toBe("Figure: OpenFlux, openflux.eu");
  });

  it("adds the credit below the chart and keeps the drawing", () => {
    const chart = '<?xml version="1.0"?><svg width="200" height="100" xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/><text style="font-family:Archivo Variable;font-size:11px">x</text></svg>';
    const { svg, height } = finishSvg(chart, 200, 100, "a < b", "one two three four five six seven eight nine ten");
    expect(svg).toContain('<path d="M0 0"/>');
    expect(svg).toContain("<title>a &lt; b</title>");
    expect(svg).not.toContain("Archivo");
    expect(svg.match(/<svg/g)).toHaveLength(1);
    expect(height).toBe(8 + 100 + 6 + 2 * 14);
    expect(svg).toContain(`viewBox="0 0 200 ${height}"`);
  });
});
