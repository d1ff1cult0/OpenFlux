import { describe, expect, it } from "vitest";
import { ContentError, markdownToBlocks } from "./markdown";
import { plain, slug, spoken, words } from "./model";

describe("markdownToBlocks", () => {
  it("converts headings with unique ids and skips the chapter title", () => {
    const b = markdownToBlocks("# Chapter\n\n## Bus types\n\n## Bus types\n\n### The slack bus\n");
    expect(b).toEqual([
      { t: "heading", level: 2, id: "bus-types", c: [{ t: "text", v: "Bus types" }] },
      { t: "heading", level: 2, id: "bus-types-2", c: [{ t: "text", v: "Bus types" }] },
      { t: "heading", level: 3, id: "the-slack-bus", c: [{ t: "text", v: "The slack bus" }] },
    ]);
  });

  it("keeps inline and display maths as TeX source", () => {
    const b = markdownToBlocks("The base is $Z_b = V_b^2/S_b$.\n\n$$\nS = V I^*\n$$\n");
    expect(b[0]).toEqual({
      t: "para",
      c: [
        { t: "text", v: "The base is " },
        { t: "math", tex: "Z_b = V_b^2/S_b" },
        { t: "text", v: "." },
      ],
    });
    expect(b[1]).toEqual({ t: "math", tex: "S = V I^*" });
  });

  it("turns callout directives into callouts with titles", () => {
    const b = markdownToBlocks(":::keyidea[Why per unit]\nValues near **1**.\n:::\n");
    expect(b).toEqual([
      {
        t: "callout",
        kind: "keyidea",
        title: [{ t: "text", v: "Why per unit" }],
        c: [{ t: "para", c: [{ t: "text", v: "Values near " }, { t: "strong", c: [{ t: "text", v: "1" }] }, { t: "text", v: "." }] }],
      },
    ]);
  });

  it("separates the solution of a worked example", () => {
    const b = markdownToBlocks("::::example[A line]\nFind the per-unit impedance.\n\n:::solution\nIt is 0.2.\n:::\n::::\n\nAfter.\n");
    expect(b).toHaveLength(2);
    expect(b[1]).toEqual({ t: "para", c: [{ t: "text", v: "After." }] });
    expect(b[0]).toMatchObject({
      t: "example",
      title: [{ t: "text", v: "A line" }],
      c: [{ t: "para" }],
      solution: [{ t: "para", c: [{ t: "text", v: "It is 0.2." }] }],
    });
  });

  it("reads multiple-choice quizzes from task lists", () => {
    const b = markdownToBlocks("::::quiz{exam}\nWhich bus fixes the angle?\n\n- [ ] PQ\n- [x] Slack\n\n:::answer\nThe slack bus.\n:::\n::::\n");
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({
      t: "quiz",
      pastExam: true,
      question: [{ t: "para" }],
      choices: [
        { c: [{ t: "text", v: "PQ" }], correct: false },
        { c: [{ t: "text", v: "Slack" }], correct: true },
      ],
      answer: [{ t: "para" }],
    });
  });

  it("rejects a quiz without a correct choice or answer", () => {
    expect(() => markdownToBlocks(":::quiz\nQ?\n\n- [ ] a\n- [ ] b\n:::\n")).toThrow(ContentError);
    expect(() => markdownToBlocks(":::quiz\nQ?\n:::\n")).toThrow(/choices or an :::answer/);
  });

  it("parses interactive components with typed parameters and tool links", () => {
    const b = markdownToBlocks('::interactive[Try it]{component="per-unit" vbase=150 sbase=100 transformer}\n\n::tool[Open the case]{href="/engineer/grid?case=x"}\n');
    expect(b).toEqual([
      { t: "interactive", component: "per-unit", props: { vbase: 150, sbase: 100, transformer: true }, caption: [{ t: "text", v: "Try it" }] },
      { t: "tool", href: "/engineer/grid?case=x", label: "Open the case", c: [] },
    ]);
  });

  it("makes an image alone in a paragraph a figure and requires alt text", () => {
    expect(markdownToBlocks('![Pi model](pi.svg "The pi model of a line")\n')).toEqual([
      { t: "figure", src: "pi.svg", alt: "Pi model", caption: [{ t: "text", v: "The pi model of a line" }] },
    ]);
    expect(() => markdownToBlocks("![](pi.svg)\n")).toThrow(/alt text/);
  });

  it("converts tables with alignment", () => {
    const b = markdownToBlocks("| Bus | V |\n|:--|--:|\n| 1 | 1.00 |\n");
    expect(b[0]).toMatchObject({ t: "table", align: ["l", "r"], head: [[{ t: "text", v: "Bus" }], [{ t: "text", v: "V" }]], rows: [[[{ t: "text", v: "1" }], [{ t: "text", v: "1.00" }]]] });
  });

  it("supports subscripts and superscripts as text directives", () => {
    expect(markdownToBlocks("CO:sub[2]\n")[0]).toEqual({ t: "para", c: [{ t: "text", v: "CO" }, { t: "sub", c: [{ t: "text", v: "2" }] }] });
  });

  it("fails loudly on unknown syntax instead of dropping content", () => {
    expect(() => markdownToBlocks(":::mystery\nx\n:::\n")).toThrow(/unknown container/);
    expect(() => markdownToBlocks("<div>x</div>\n")).toThrow(/raw HTML/);
    expect(() => markdownToBlocks("::interactive{}\n")).toThrow(/component=/);
    // equal fences: the inner close also closes the outer, leaving a stray fence
    expect(() => markdownToBlocks(":::example\nx\n\n:::solution\ny\n:::\n:::\n")).toThrow(/unbalanced directive fence/);
  });
});

describe("model helpers", () => {
  it("slugs headings to ASCII ids", () => {
    expect(slug("Newton–Raphson in één stap")).toBe("newton-raphson-in-een-stap");
    expect(slug("***")).toBe("section");
  });
  it("extracts plain text and counts words", () => {
    const b = markdownToBlocks("## Title\n\nOne *two* three.\n");
    expect(plain(b[1].t === "para" ? b[1].c : [])).toBe("One two three.");
    expect(words(b)).toBe(4);
  });
  it("reads maths as words for accessible names", () => {
    expect(spoken([{ t: "math", tex: "160\\ \\Omega" }])).toBe("160 ohm");
    expect(spoken([{ t: "math", tex: "\\frac{2}{3}" }, { t: "text", v: " pu" }])).toBe("2/3 pu");
    expect(spoken([{ t: "math", tex: "Z_\\text{base}" }])).toBe("Zbase");
  });
});
