// Not from ./fixtures: data pages may fail to get data here, and this is about their layout.
import { expect, test } from "playwright/test";

/** Pages of one kind differ in their text only, so one of each is enough. */
const KINDS = [/^\/learn\/guides\/./, /^\/learn\/power-flow-fundamentals\/./, /^\/learn\/practice\/./, /^\/engineer\/networks\/./, /^\/explore\/prices\/./];

test("text is wide enough to read on a wide screen, on every kind of page", async ({ page, request }) => {
  test.setTimeout(120_000);
  const paths = [...(await (await request.get("/sitemap.xml")).text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
  const chosen = paths.filter((p) => {
    const kind = KINDS.find((k) => k.test(p));
    return !kind || paths.find((q) => kind.test(q)) === p;
  });
  expect(chosen.length).toBeGreaterThan(25);
  await page.setViewportSize({ width: 1920, height: 1080 });
  for (const path of chosen) {
    await page.goto(path);
    const narrow = await page.evaluate(() =>
      [...document.querySelectorAll("main p, main h1, main h2, main pre")]
        .filter((e) => (e.textContent ?? "").length > 60 && (e as HTMLElement).checkVisibility())
        .filter((e) => e.getBoundingClientRect().width < 180)
        .map((e) => (e.textContent ?? "").slice(0, 60)),
    );
    expect(narrow, path).toEqual([]);
  }
});
