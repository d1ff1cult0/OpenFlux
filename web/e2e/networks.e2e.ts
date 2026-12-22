import fs from "node:fs";
import path from "node:path";
import { expect, test } from "./fixtures";

test("the page of a network shows the solution that the workbench finds", async ({ page }) => {
  // One with the set points of the file, one that needs balancing.
  for (const [name, id] of [
    ["IEEE 14-bus system", "pglib_case14_ieee"],
    ["New England 39-bus system", "pglib_case39_epri"],
  ]) {
    await page.goto("/engineer/networks");
    await page.getByRole("link", { name, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    const losses = (await page.locator(".prose").first().innerText()).match(/losses of ([\d.,]+) MW/)![1];
    await expect(page.getByRole("link", { name: "Bus voltages" })).toHaveAttribute("href", `/cases/${id}-buses.csv`);
    await page.getByRole("link", { name: "Open in the workbench" }).click();
    await expect(page.locator(".inspector")).toContainText(losses);
  }
});

test("the files of a network are the original and its solution", async ({ request }) => {
  const original = path.resolve(__dirname, "../../validation/cases/pglib/pglib_opf_case118_ieee.m");
  expect(await (await request.get("/cases/pglib_case118_ieee.m")).text()).toBe(fs.readFileSync(original, "utf8"));
  const csv = (await (await request.get("/cases/pglib_case118_ieee-buses.csv")).text()).trim().split("\n");
  expect(csv).toHaveLength(119);
  const html = await (await request.get("/engineer/networks/pglib_case118_ieee")).text();
  const dataset = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1]);
  expect(dataset.license).toBe("https://creativecommons.org/licenses/by/4.0/");
  expect((await request.get("/engineer/networks/none")).status()).toBe(404);
});
