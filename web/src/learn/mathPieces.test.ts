import katex from "katex";
import { expect, it } from "vitest";
import { mathPieces } from "./mathPieces";
import { practiceSet } from "./practice";
import { TOPICS } from "./practiceTopics";

const tex = String.raw;

it("cuts between formulas and before the second =", () => {
  expect(mathPieces(tex`a = b, \qquad c = d = e`)).toEqual([["a = b,"], ["c = d", "{}= e"]]);
  expect(mathPieces(tex`Q = 5\ \text{Mvar}`)).toEqual([[tex`Q = 5\ \text{Mvar}`]]);
});

it("does not cut inside braces, brackets and matrices", () => {
  for (const one of [tex`x = \frac{a = b = c}{d \qquad e}`, tex`\begin{bmatrix} a = b = c \end{bmatrix}`, tex`y = \left( a = b = c \right)`]) expect(mathPieces(one)).toEqual([[one]]);
});

it("leaves pieces that parse, in every practice problem", () => {
  const all = [...TOPICS.flatMap((t) => t.method), ...[1, 2, 3].flatMap((set) => practiceSet(set).flatMap((p) => p.solution))];
  const formulas = all.flatMap((t) => [...t.matchAll(/\$\$([^$]+)\$\$/g)].map((m) => m[1]));
  expect(formulas.length).toBeGreaterThan(80);
  for (const f of formulas) for (const piece of mathPieces(f).flat()) katex.renderToString(piece, { displayMode: true, throwOnError: true, strict: "ignore" });
});
