import { expect, it } from "vitest";
import { priceColor, priceColors } from "./priceColors";

const blue = (hex: string) => parseInt(hex.slice(5, 7), 16) > parseInt(hex.slice(1, 3), 16);

it("is blue below zero only", () => {
  expect(blue(priceColor(-1, -20, 200))).toBe(true);
  expect(blue(priceColor(0, -20, 200))).toBe(false);
  expect(blue(priceColor(5, -20, 200))).toBe(false);
  // The scale turns where the price does, also just below zero.
  for (const min of [-3, -20, -300]) {
    const scale = priceColors(min, 600);
    const last = scale.findLastIndex(blue);
    expect(Math.abs(min + ((600 - min) * last) / (scale.length - 1))).toBeLessThan(2);
  }
  expect(priceColors(0, 200).some(blue)).toBe(false);
});

it("keeps a slightly negative price light", () => {
  expect(priceColor(-5, -5, 100)).not.toBe(priceColor(-100, -100, 100));
  expect(priceColor(-500, -500, 100)).toBe("#2f6f9f");
});
