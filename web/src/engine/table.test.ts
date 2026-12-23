import { describe, expect, it } from "vitest";
import { readNumbers, readTable, toNumber } from "./table";

const values = (text: string) => readNumbers(text, "Row").map((r) => r.values);

describe("a table", () => {
  it.each([
    ["a book", "1 2 0.02 0.1\n1  3  .5  2e-2"],
    ["commas", "1,2,0.02,0.1\n1, 3, .5, 2e-2,"],
    ["a spreadsheet", "1\t2\t0.02\t0.1\n1\t3\t.5\t2e-2\t\t"],
    ["a spreadsheet with decimal commas", "1\t2\t0,02\t0,1\n1\t3\t,5\t2,0e-2"],
    ["a file with ; and decimal commas", "1;2;0,02;0,1\r\n1;3;0,5;0,02;"],
    ["MATLAB, on one line", "Z = [1 2 0.02 0.1; 1 3 0.5 0.02];"],
    ["MATLAB, with commas", "[1, 2, 0.02, 0.1; 1,3,0.5,0.02]"],
    ["MATLAB, on more lines", "mpc.branch = [\n\t1\t2\t0.02\t0.1;\n\t1\t3\t0.5\t0.02;\n];"],
    ["tabs and spaces", "1 2\t0.02 0.1 % comment, with 0,5\n\n1 3\t0.5 0.02"],
  ])("can come from %s", (_, text) => {
    expect(values(text)).toEqual([
      [1, 2, 0.02, 0.1],
      [1, 3, 0.5, 0.02],
    ]);
  });

  it("can have the minus signs of a book", () => {
    expect(values("3 \u22121.5 \u20130.6")).toEqual([[3, -1.5, -0.6]]);
  });

  it.each([
    ["1\t3\t\t0.2\t0.03", "Row 1: column 3 is empty"],
    ["1 2 0 1\n1,2,,0.2,0.03", "Row 2: column 3 is empty"],
    ["1;2;;0,2", "Row 1: column 3 is empty"],
    ["1 2 0,02 0,1", "use a point"],
    ["1 2 0, 02 0, 08", "use a point"],
    ["1,2,0,02,0,1", "use a point"],
    ["1,2,0,02", "use a point"],
    ["1,2,0,2,0,1", "use a point"],
    ["1\t2\t0,02\t1,234", "write 1,234 without a comma"],
    ["1 2 0.1 x", '"x" is not a number'],
    ["1 2 0.1 1 0.2.1", '"0.2.1" is not a number'],
  ])("is refused if it can be read in two ways: %j", (text, message) => {
    expect(() => values(text)).toThrow(message);
  });

  it("keeps words", () => {
    expect(readTable("1 slack 1.04; 2 PQ -1 0", "Bus row")).toEqual([
      { at: "Bus row 1", cells: ["1", "slack", "1.04"] },
      { at: "Bus row 2", cells: ["2", "PQ", "-1", "0"] },
    ]);
  });
});

it("a number can have a decimal comma, but not one that may be for thousands", () => {
  expect(["0,125", "12,5", "-0.5", "\u22120,5", " 3 ", "1e3"].map(toNumber)).toEqual([0.125, 12.5, -0.5, -0.5, 3, 1000]);
  for (const text of ["", "1,234", "1,2,3", "a", "1 2"]) expect(toNumber(text)).toBeNaN();
});
