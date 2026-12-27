import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { Page } from "playwright/test";
import { expect, ROOT, test } from "./fixtures";

type Row = Record<string, string>;

/** Presses a download button and reads the CSV file, whose cells need no quotes. */
async function download(page: Page, button: string): Promise<{ name: string; rows: Row[] }> {
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: button }).click();
  const file = await waiting;
  const [head, ...lines] = (await readFile(await file.path(), "utf8")).trim().split("\r\n").map((l) => l.split(","));
  return { name: file.suggestedFilename(), rows: lines.map((l) => Object.fromEntries(head.map((h, i) => [h, l[i]]))) };
}

async function make(page: Page, network: string, students: number, seed: string) {
  const form = page.locator("section[aria-labelledby=assignment] form");
  await form.getByLabel("Network").selectOption({ label: network });
  await form.getByLabel("Students").fill(String(students));
  await form.getByLabel("Seed text").fill(seed);
  await form.getByRole("button", { name: "Make the assignment" }).click();
  await expect(form.getByRole("status")).toHaveText(`${students} variants ready`);
}

/** The workbench shows the answers of one row of the key. */
async function expectAnswers(page: Page, key: Row) {
  const inspector = page.locator(".inspector");
  const reading = (name: string) => inspector.locator(".reading").filter({ hasText: name }).locator(".v");
  await expect(inspector).toContainText(`loads × ${(Number(key.load_percent) / 100).toFixed(2)}`);
  await expect(reading("Losses")).toHaveText(`${Number(key.losses_mw).toFixed(1)}MW`);
  await expect(reading("V min")).toContainText(Number(key.lowest_voltage_pu).toFixed(3));
  await expect(reading("Overloads")).toHaveText(key.overloaded_branches);
  // Sorted by loading, the first row is the heaviest branch, apart from the line that is out and selected.
  await page.getByRole("tab", { name: "Branches" }).click();
  await expect(page.locator(".inspector tbody tr:not([data-selected])").first()).toContainText(`${key.highest_loading_from_bus}–${key.highest_loading_to_bus}`);
}

test("an assignment has a case for every student, and its links lead to the answers of the key", async ({ page, context }) => {
  await page.goto("/teach");
  // The second network needs its generation balanced.
  for (const [network, id] of [
    ["IEEE 14-bus system", "pglib_case14_ieee"],
    ["New England 39-bus system", "pglib_case39_epri"],
  ]) {
    await make(page, network, 30, "e2e");
    await expect(page.locator(".teach-question")).toContainText(`/engineer/grid?case=${id}`);
    await expect(page.locator(".teach-tool table.data tbody tr")).toHaveCount(30);
    const students = await download(page, "List for students");
    const key = await download(page, "Answer key");
    expect([students.name, key.name]).toEqual([`${id}-students.csv`, `${id}-answer-key.csv`]);
    expect(Object.keys(students.rows[0])).toEqual(["student", "network", "load_percent", "line", "from_bus", "to_bus", "link"]);
    expect(new Set(key.rows.map((r) => [r.losses_mw, r.lowest_voltage_pu, r.highest_loading_percent].join())).size).toBe(30);
    for (const i of [0, 13, 29]) {
      expect(key.rows[i]).toMatchObject(students.rows[i]);
      const student = await context.newPage();
      await student.goto(students.rows[i].link);
      await expectAnswers(student, key.rows[i]);
      await student.close();
    }
  }
});

test("a student who follows the question finds the answers of the key", async ({ page, context }) => {
  await page.goto("/teach");
  await make(page, "IEEE 14-bus system", 5, "by hand");
  const [key] = (await download(page, "Answer key")).rows;
  const question = await page.locator(".teach-question pre").innerText();
  const student = await context.newPage();
  await student.goto(question.match(/https?:\/\/\S+/)![0]);
  await expect(student.locator(".inspector")).toContainText("converged");
  await student.getByRole("slider", { name: "Load" }).fill(String(Number(key.load_percent) / 100));
  await student.getByRole("tab", { name: "Branches" }).click();
  await student.getByRole("button", { name: `Select branch ${key.line} (` }).click();
  await student.getByRole("tab", { name: "Selection" }).click();
  await student.getByLabel(`Branch ${key.line} in service`).uncheck();
  await expectAnswers(student, key);
});

test("the same seed text gives the same variants", async ({ page }) => {
  const table = page.locator(".teach-tool table.data tbody");
  await page.goto("/teach");
  await make(page, "IEEE 14-bus system", 12, "group A");
  const first = await table.innerText();
  await page.reload();
  await make(page, "IEEE 14-bus system", 12, "group B");
  expect(await table.innerText()).not.toBe(first);
  // Other settings take the old variants off the page.
  await page.locator("section[aria-labelledby=assignment] form").getByLabel("Seed text").fill("group A");
  await expect(table).toHaveCount(0);
  await make(page, "IEEE 14-bus system", 20, "group A");
  expect((await table.innerText()).startsWith(first)).toBe(true);
});

test("the page gives the code of a live network and links to studies", async ({ page }) => {
  await page.goto("/teach");
  const tool = page.locator(".teach-tool").first();
  await tool.getByLabel("Network").selectOption({ label: "IEEE 30-bus system" });
  await tool.getByLabel("Load at the start").selectOption({ label: "110 %" });
  await expect(tool.locator("pre")).toContainText('/embed/pglib_case30_ieee?load=1.1" title="IEEE 30-bus system, interactive power flow"');
  await tool.locator("iframe").scrollIntoViewIfNeeded();
  await expect(tool.frameLocator("iframe").locator(".live-readout")).toContainText("312 MW");

  await page.getByRole("link", { name: "IEEE 14-bus system, line 1 out, 110 % load" }).click();
  await expect(page.locator(".inspector")).toContainText("loads × 1.10");
  await page.goBack();
  await page.getByRole("link", { name: "Every single outage of the same system" }).click();
  await expect(page).toHaveURL(/\/engineer\/lab\?/);
  await expect(page.getByLabel("Network", { exact: true })).toHaveValue("pglib_case14_ieee");
});

test("the page fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/teach");
  await make(page, "IEEE 118-bus system", 3, "");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test("without a seed text every assignment is new, and the text is shown", async ({ page }) => {
  const form = page.locator("section[aria-labelledby=assignment] form");
  const seeds = [];
  for (let i = 0; i < 2; i++) {
    await page.goto("/teach");
    await form.getByLabel("Students").fill("3");
    await form.getByRole("button", { name: "Make the assignment" }).click();
    await expect(form.getByRole("status")).toHaveText("3 variants ready");
    seeds.push(await form.getByLabel("Seed text").inputValue());
  }
  expect(seeds[0]).toMatch(/^\w{4}-\w{4}-\w{4}$/);
  expect(seeds[1]).not.toBe(seeds[0]);
});

test("the load of the workbench can be typed", async ({ page }) => {
  await page.goto("/engineer/grid?case=pglib_case14_ieee");
  const inspector = page.locator(".inspector");
  await expect(inspector).toContainText("converged");
  const box = page.getByRole("spinbutton", { name: "Load in percent" });
  await box.fill("88");
  await expect(inspector).toContainText("loads × 0.88");
  await expect(page.getByRole("slider", { name: "Load" })).toHaveValue("0.88");
  await box.fill("8"); // on the way to something else
  await expect(inspector).toContainText("loads × 0.88");
  await box.blur();
  await expect(box).toHaveValue("88");
});

test("a network of your own goes into a course page by its link, and not to the server", async ({ page, context, baseURL }) => {
  const seen: string[] = [];
  context.on("request", (r) => seen.push(r.url() + (r.postData() ?? "")));
  const guide = readFileSync(path.join(ROOT, "content/learn/guides/chapters/three-bus-load-flow.md"), "utf8");
  const fragment = /#(network=[\w-]+)/.exec(guide)![1];
  await page.goto("/teach");
  const tool = page.locator(".teach-tool").first();
  const field = tool.getByLabel("or the link of your own");
  await field.fill("https://openflux.eu/engineer/grid?case=pglib_case14_ieee");
  const warning = tool.getByText("There is no network of your own in this link.");
  await expect(warning).toBeVisible();
  await field.fill(`https://openflux.eu/engineer/grid#${fragment}&at=0_0_1000_0_500_800`);
  await expect(warning).toHaveCount(0);
  await expect(tool.locator("pre")).toContainText(`/embed/own#${fragment}&amp;at=0_0_1000_0_500_800"`);

  // The code on another site, for the server of this test.
  const code = (await tool.locator("pre").first().innerText()).replace(/src="https?:\/\/[^/]+/, `src="${baseURL}`);
  const site = http.createServer((_, res) => res.setHeader("Content-Type", "text/html").end(`<title>Lecture</title>${code.replace("/embed/own#", "/embed/own?out=1&amp;load=1.1#")}`));
  await new Promise<void>((listening) => site.listen(0, "127.0.0.1", listening));
  const lecture = await context.newPage();
  await lecture.goto(`http://127.0.0.1:${(site.address() as AddressInfo).port}/`);
  const frame = lecture.frameLocator("iframe");
  await expect(frame.locator(".live-readout")).toContainText("165 MW");
  await expect(frame.getByRole("combobox")).toContainText("Out: 1–2");
  const losses = await frame.locator(".live-readout div").filter({ hasText: "Losses" }).locator("dd").innerText();
  const [workbench] = await Promise.all([context.waitForEvent("page"), frame.getByRole("link", { name: "Open in OpenFlux" }).click()]);
  await expect(workbench.locator(".inspector")).toContainText("loads × 1.10");
  await expect(workbench.locator(".inspector .readings")).toContainText(`Losses${losses.replace(" ", "")}`);
  await expect(workbench.getByRole("application", { name: "Network diagram with 3 buses and 3 branches" })).toBeVisible();
  site.close();
  expect(seen.filter((u) => new URL(u.split("{")[0]).pathname.startsWith("/api/") || u.replace(/#.*/, "").includes("network="))).toEqual([]);

  await page.goto("/embed/own#network=AAAA");
  await expect(page.getByRole("alert").filter({ hasText: "no network in this address" })).toBeVisible();
});

test("an assignment on a network of your own, which has no ratings", async ({ page, context }) => {
  const seen: string[] = [];
  context.on("request", (r) => seen.push(r.url().replace(/#.*/, "") + (r.postData() ?? "")));
  const guide = readFileSync(path.join(ROOT, "content/learn/guides/chapters/three-bus-load-flow.md"), "utf8");
  await page.goto("/teach");
  const form = page.locator("section[aria-labelledby=assignment] form");
  await form.getByLabel("or the link of your own").fill(`https://openflux.eu/engineer/grid#${/#(network=[\w-]+)/.exec(guide)![1]}`);
  await form.getByLabel("Students").fill("20");
  await form.getByLabel("Seed text").fill("own");
  await form.getByRole("button", { name: "Make the assignment" }).click();
  await expect(form.getByRole("status")).toHaveText("20 variants ready");
  await expect(page.locator(".teach-question")).toContainText("A line out of service: 3-bus problem");
  await expect(page.locator(".teach-question")).not.toContainText("rating");
  await expect(page.getByRole("columnheader", { name: "Overloads" })).toHaveCount(0);
  const key = await download(page, "Answer key");
  expect(key.name).toBe("own-network-answer-key.csv");
  expect(Object.keys(key.rows[0]).at(-1)).toBe("lowest_voltage_bus");
  for (const row of [key.rows[0], key.rows[19]]) {
    const student = await context.newPage();
    await student.goto(row.link);
    const inspector = student.locator(".inspector");
    await expect(inspector).toContainText(`loads × ${(Number(row.load_percent) / 100).toFixed(2)}`);
    await expect(inspector.locator(".reading").filter({ hasText: "Losses" }).locator(".v")).toHaveText(`${Number(row.losses_mw).toFixed(1)}MW`);
    await expect(inspector.locator(".reading").filter({ hasText: "V min" }).locator(".v")).toContainText(Number(row.lowest_voltage_pu).toFixed(3));
    await student.close();
  }
  expect(seen.filter((u) => u.includes("/api/") || u.includes("network="))).toEqual([]);
});
