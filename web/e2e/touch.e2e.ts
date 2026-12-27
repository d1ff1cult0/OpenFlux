import { devices, expect, test } from "playwright/test";
import { PILLARS } from "../src/site";

const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices["iPhone 13"];
test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

// Safari zooms in on a field with text under 16 px, and a target under 24 px is hard to hit (WCAG 2.5.8).
test("on a phone, fields do not make the page zoom and buttons are large enough", async ({ page }) => {
  test.setTimeout(180_000);
  const paths = ["/teach", "/learn/practice/per-unit", ...PILLARS.flatMap((p) => p.items).map((it) => it.href)];
  for (const path of new Set(paths.filter((p) => p.startsWith("/")))) {
    await page.goto(path);
    await page.waitForLoadState("load");
    const found = await page.evaluate(() => {
      const shown = (e: Element) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 1;
      const name = (e: Element) => `${e.tagName} ${(e.getAttribute("aria-label") || e.textContent || e.id).trim().slice(0, 40)}`;
      const fields = [...document.querySelectorAll("input:not([type=checkbox], [type=radio], [type=range]), select, textarea")];
      const targets = [...document.querySelectorAll("main button, main summary, main select")];
      return {
        zoom: fields.filter((e) => shown(e) && parseFloat(getComputedStyle(e).fontSize) < 16).map(name),
        small: targets.filter((e) => shown(e) && e.getBoundingClientRect().height < 24).map(name),
        wide: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect.soft(found, path).toEqual({ zoom: [], small: [], wide: 0 });
  }
});
