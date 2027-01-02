import fs from "node:fs";
import { expect, it } from "vitest";

it("the BibTeX entry has the version and the year of CITATION.cff", () => {
  const cff = fs.readFileSync(new URL("../../../CITATION.cff", import.meta.url), "utf8");
  const cite = fs.readFileSync(new URL("./Cite.tsx", import.meta.url), "utf8");
  expect(cite).toContain(`Version ${/^version: "?([\d.]+)/m.exec(cff)![1]}}`);
  expect(cite).toContain(`{${/^date-released: "?(\d{4})/m.exec(cff)![1]}}`);
});
