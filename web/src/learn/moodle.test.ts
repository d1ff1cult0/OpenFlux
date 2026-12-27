import { describe, expect, it } from "vitest";
import { field, moodleXml, paragraph } from "./moodle";
import { judge, problemOf, type Ask } from "./practice";
import { TOPICS } from "./practiceTopics";

/** The way Moodle reads an embedded number: the first answer that is near enough counts. */
function moodle(cloze: string, answer: number): { right: boolean; hint: string | null } {
  const body = cloze.match(/^\{1:NUMERICAL:(.*)\}$/)![1];
  for (const one of body.split(/(?<!\\)~/)) {
    const [, right, value, tolerance, hint] = one.match(/^(=|%0%)(-?[\d.]+):([\d.]+)(?:#(.*))?$/)!;
    if (Math.abs(answer - Number(value)) <= Number(tolerance)) return { right: right === "=", hint: hint?.replace(/\\(.)/g, "$1").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&") ?? null };
  }
  return { right: false, hint: null };
}

describe("practice problems for Moodle", () => {
  it("marks every answer as the website does", () => {
    for (const { id } of TOPICS)
      for (const set of [1, 2, 3, 77, 4021])
        for (const ask of problemOf(id, set).ask) {
          const cloze = field(ask);
          const near = ask.tolerance ?? 0.01;
          const tries = [1, 1 + near * 0.9, 1 - near * 0.9, 1.03, -1, 10, 0.001, 1.7].map((k) => k * ask.value).concat((ask.traps ?? []).map((t) => t.value));
          for (const answer of tries) {
            const ours = judge(answer, ask);
            expect(moodle(cloze, answer), `${id} ${set} ${ask.label} ${answer}`).toEqual({ right: ours.right, hint: ours.right ? null : ours.hint });
          }
        }
  });

  it("escapes what has a meaning in an embedded answer", () => {
    const ask: Ask = { label: "x", unit: "", value: 2, digits: 1, traps: [{ value: 3, hint: "V/X is {1} ~ 50 % # \"<2>\"" }] };
    expect(field(ask)).toContain('#V/X is {1\\} &#126; 50 % # "&lt;2&gt;"~');
  });

  it("writes formulas for MathJax", () => {
    expect(paragraph("With $a < b$:$$x = 1$$")).toBe("<p>With \\(a &lt; b\\):</p>\n<p>\\[x = 1\\]</p>");
  });

  it("makes a category per kind and a question per set", () => {
    const xml = moodleXml(["per-unit", "y-bus"], 3, 9998);
    expect(xml.match(/type="category"/g)).toHaveLength(2);
    expect([...xml.matchAll(/<idnumber>(.*?)</g)].map((m) => m[1])).toEqual(["per-unit", "y-bus"].flatMap((k) => [9998, 9999, 1].map((n) => `openflux-${k}-${n}`)));
    // No formula is left between dollar signs.
    expect(moodleXml(TOPICS.map((t) => t.id), 2).replaceAll("$course$", "")).not.toContain("$");
  });
});
