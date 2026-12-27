import { PILLARS } from "../src/site";
import { expect, test } from "./fixtures";

test("a calculator prints as a calculation, without the rest of the page", async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    window.print = () => document.documentElement.setAttribute("data-printed", "");
  });
  for (const { href } of PILLARS.flatMap((p) => p.items).filter((it) => it.within === "/engineer/calculators")) {
    await page.emulateMedia({ media: "screen" });
    await page.goto(href);
    await page.getByRole("button", { name: "Print", exact: true }).first().click();
    await expect(page.locator("html"), href).toHaveAttribute("data-printed", "");
    await page.emulateMedia({ media: "print" });
    await expect(page.getByText(`Calculated with OpenFlux, https://openflux.eu${href}`).first(), href).toBeVisible();
    await expect(page.locator(".per-unit-page > .prose:visible, .copy-link button:visible, .site-footer:visible, .price-embed:visible"), href).toHaveCount(0);
    // Nothing is cut off at the side of a box that scrolls on the screen.
    expect(await page.locator(".ybus-scroll, .transmission-scroll").evaluateAll((es) => es.filter((e) => getComputedStyle(e).overflowX !== "visible").length), href).toBe(0);
  }
});
