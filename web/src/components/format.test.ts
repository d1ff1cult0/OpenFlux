import { expect, it } from "vitest";
import { fmt } from "./format";

it("gives a number that rounds to zero no minus sign", () => {
  expect([fmt(-0.01), fmt(-0.06), fmt(0.4, 0), fmt(-1234.5), fmt(null), fmt(NaN)]).toEqual(["0.0", "-0.1", "0", "-1,234.5", "–", "–"]);
});
