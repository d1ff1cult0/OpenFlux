import http from "node:http";
import type { AddressInfo } from "node:net";
import { PILLARS } from "../src/site";
import { expect, test } from "./fixtures";

const CALCULATORS = PILLARS.flatMap((p) => p.items).filter((it) => it.within === "/engineer/calculators");

test("every calculator has a page for a frame, and its own page gives the code", async ({ page, request }) => {
  test.setTimeout(120_000);
  for (const { href, label } of CALCULATORS) {
    const embed = href.replace("/engineer/", "/embed/calculators/");
    await page.goto(href);
    await expect(page.locator(".price-embed pre"), href).toContainText(`${embed}" title="${label} calculator"`);
    const response = await request.get(embed);
    expect(response.headers()["content-security-policy"], embed).toContain("frame-ancestors *");
    await page.setViewportSize({ width: 340, height: 700 });
    await page.goto(embed);
    await expect(page.getByRole("heading", { level: 1, name: label })).toBeVisible();
    // Nothing leads to another page inside the frame.
    const links = await page.locator("main a[href]").evaluateAll((as) => as.filter((a) => !a.getAttribute("href")!.startsWith("#") && a.getAttribute("target") !== "_blank").map((a) => a.outerHTML));
    expect(links, embed).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${embed} fits`).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 1280, height: 900 });
  }
  expect((await request.get("/embed/calculators/nothing")).status()).toBe(404);
});

test("a calculator works in the page of somebody else, with the numbers of a copied link", async ({ page, context, baseURL }) => {
  const site = http.createServer((_, res) => res.setHeader("Content-Type", "text/html").end(`<title>Lecture</title><iframe src="${baseURL}/embed/calculators/power-factor#power-factor=kw=200" width="900" height="700"></iframe>`));
  await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
  try {
    await page.goto(`http://127.0.0.1:${(site.address() as AddressInfo).port}/`);
    const frame = page.frameLocator("iframe");
    await expect(frame.getByRole("spinbutton").first()).toHaveValue("200");
    const opened = context.waitForEvent("page");
    await frame.getByRole("link", { name: "Method, formulas and practice at OpenFlux" }).click();
    await (await opened).close();
    await page.goto(`${baseURL}/embed/calculators/y-bus`);
    const workbench = context.waitForEvent("page");
    await page.locator("button[title^=\"Opens the Grid workbench\"]").click();
    await expect(await workbench).toHaveURL(/\/engineer\/grid/);
  } finally {
    site.close();
  }
});
