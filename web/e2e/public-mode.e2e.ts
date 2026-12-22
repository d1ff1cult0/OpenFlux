import { expect, test } from "./fixtures";

test("a restricted dataset is withheld, by the API and in the view", async ({ page, request }) => {
  const res = await request.get("/api/data/prices?source=entsoe&zones=BE");
  expect(res.ok()).toBe(true);
  const { frames } = await res.json();
  expect(frames.BE).toMatchObject({ withheld: true, license: { class: "restricted" } });
  expect(frames.BE).not.toHaveProperty("series");
  expect(frames.BE).not.toHaveProperty("timestamps");

  // The Markets view asks for the open source. Pointing its request at the
  // restricted one shows the server's real refusal, without upstream traffic.
  await page.route("**/api/data/prices?*", (route) => route.continue({ url: `${route.request().url()}&source=entsoe` }));
  await page.goto("/explore/markets");
  const notices = page.getByRole("status").filter({ hasText: "withheld." });
  await expect(notices).toHaveCount(4);
  await expect(notices.first()).toContainText("ENTSO-E day-ahead price BE: withheld.");
  await expect(notices.first()).toContainText("not licensed for public redistribution");
});
