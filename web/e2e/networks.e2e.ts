import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { expect, test } from "./fixtures";

test("the page of a network shows the solution that the workbench finds", async ({ page }) => {
  // One with the set points of the file, one that needs balancing.
  for (const [name, id] of [
    ["IEEE 14-bus system", "pglib_case14_ieee"],
    ["New England 39-bus system", "pglib_case39_epri"],
  ]) {
    await page.goto("/engineer/networks");
    await page.getByRole("table").getByRole("link", { name, exact: true }).click();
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
  const facts = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1])["@graph"];
  const dataset = facts.find((x: { "@type": string }) => x["@type"] === "Dataset");
  expect(dataset.license).toBe("https://creativecommons.org/licenses/by/4.0/");
  expect((await request.get("/engineer/networks/none")).status()).toBe(404);
});

test("a network can be played with on another site, and no other page can be framed", async ({ page, request, baseURL }) => {
  // The other site: a server of its own, as a browser does not let a page that the test makes up frame a local address.
  const site = http.createServer((_, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end(`<title>Lecture</title><iframe src="${baseURL}/embed/pglib_case14_ieee?out=1&amp;load=1.1" width="800" height="620"></iframe>`);
  });
  await new Promise<void>((listening) => site.listen(0, "127.0.0.1", listening));
  await page.goto(`http://127.0.0.1:${(site.address() as AddressInfo).port}/`);
  const frame = page.frameLocator("iframe");
  await expect(frame.locator(".live-readout")).toContainText("285 MW");
  await expect(frame.getByRole("combobox")).toContainText("Out: 1–2");
  await expect(frame.getByRole("link", { name: "Open in OpenFlux" })).toHaveAttribute("href", "/engineer/grid?case=pglib_case14_ieee&out=1&load=1.1");

  await frame.getByRole("button", { name: "Reset" }).click();
  await expect(frame.locator(".live-readout")).toContainText("259 MW");
  const losses = frame.locator(".live-readout div").filter({ hasText: "Losses" });
  await expect(losses).toContainText("16.7 MW");
  // A click on a line takes it out, a second one puts it back.
  await frame.locator(".branch .hit").nth(1).click({ force: true });
  await expect(losses).not.toContainText("16.7 MW");
  await frame.locator(".branch .hit").nth(1).click({ force: true });
  await expect(losses).toContainText("16.7 MW");

  site.close();

  for (const path of ["/", "/engineer/grid", "/engineer/networks/pglib_case14_ieee"]) {
    const headers = (await request.get(path)).headers();
    expect(headers["x-frame-options"], path).toBe("DENY");
    expect(headers["content-security-policy"], path).toContain("frame-ancestors 'none'");
  }
  const embed = (await request.get("/embed/pglib_case14_ieee")).headers();
  expect(embed["x-frame-options"]).toBeUndefined();
  expect(embed["content-security-policy"]).toContain("frame-ancestors *");
});
