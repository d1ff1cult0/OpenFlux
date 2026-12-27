import { expect, test } from "./fixtures";

// React throws away what the server sent when the browser writes another text, for example another time zone or date.
test("the browser agrees with the page of the server, in another time zone", async ({ page, request, problems }) => {
  test.setTimeout(240_000);
  const urls = [...(await (await request.get("/sitemap.xml")).text()).matchAll(/<loc>https?:\/\/[^/]+([^<]*)<\/loc>/g)].map((m) => m[1] || "/");
  // Of the guides, chapters, networks and prices a few are enough: they share their code.
  const seen = new Map<string, number>();
  const some = urls.filter((url) => {
    const kind = /^\/(learn\/.+|engineer\/networks|explore\/prices|nl|de|fr)\//.exec(url)?.[1];
    if (!kind) return true;
    seen.set(kind, (seen.get(kind) ?? 0) + 1);
    return seen.get(kind)! <= 2;
  });
  expect(some.length).toBeGreaterThan(40);
  const wrong: string[] = [];
  for (const url of some) {
    problems.length = 0;
    await page.goto(url);
    await page.waitForLoadState("load");
    await page.waitForTimeout(400);
    wrong.push(...problems.filter((p) => /React error|ydrat/.test(p)).map((p) => `${url}: ${p.slice(0, 90)}`));
  }
  // Data that are not there in this test are not what it is about.
  problems.length = 0;
  expect(wrong).toEqual([]);
});
