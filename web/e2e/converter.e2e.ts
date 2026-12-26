import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, ROOT, test } from "./fixtures";

const RAW = path.join(ROOT, "crates/openflux-io/tests/data/powermodels/three_winding_mag_test.raw");

test("converts a PSS/E file without sending it, and opens it in the workbench", async ({ page }) => {
  await page.goto("/engineer/convert");
  const uploads: string[] = [];
  page.on("request", (r) => r.method() !== "GET" && uploads.push(r.url()));
  await page.getByLabel("Network file to convert").setInputFiles(RAW);
  await expect(page.locator(".converter")).toContainText("three_winding_mag_test.raw is converted.");
  await expect(page.locator(".converter")).toContainText("(2 notes)");
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download MATPOWER case" }).click();
  const file = await waiting;
  expect(file.suggestedFilename()).toBe("three_winding_mag_test.m");
  const text = await readFile(await file.path(), "utf8");
  expect(text).toContain("% Converted from three_winding_mag_test.raw\n% Import: ");
  expect(uploads).toEqual([]);

  await page.getByRole("button", { name: "Solve it in the Grid workbench" }).click();
  await expect(page.locator(".inspector")).toContainText("converged");
  await expect(page.locator(".inspector")).toContainText("(2 notes)");
});

test("says what the MATPOWER case leaves out", async ({ page }) => {
  await page.goto("/engineer/convert");
  const network = {
    format: "openflux.network", version: 0, name: "two loads", base_mva: 100,
    buses: [{ id: 1, kind: "slack", base_kv: 110 }],
    loads: [{ bus: 1, p_mw: 1 }, { bus: 1, p_mw: 2 }, { bus: 1, p_mw: 3, in_service: false }],
  };
  await page.getByLabel("Network file to convert").setInputFiles({ name: "grid.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(network)) });
  await expect(page.locator(".converter")).toContainText("In the MATPOWER case: left out 1 load that is out of service; added 1 load to another load at the same bus.");
});

test("converts a MATPOWER case to a PSS/E file that can be read again", async ({ page }) => {
  await page.goto("/engineer/convert");
  const input = page.getByLabel("Network file to convert");
  await input.setInputFiles(path.join(ROOT, "validation/cases/pglib/pglib_opf_case118_ieee.m"));
  await expect(page.locator(".converter")).toContainText("In the PSS/E file: wrote the charging of 2 transformers as shunts at both buses");
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PSS/E file" }).click();
  const file = await waiting;
  expect(file.suggestedFilename()).toBe("pglib_opf_case118_ieee.raw");
  const text = await readFile(await file.path(), "utf8");
  expect(text.split("\n")[2]).toBe("Converted from pglib_opf_case118_ieee.m");
  await input.setInputFiles({ name: "again.raw", mimeType: "text/plain", buffer: Buffer.from(text) });
  await expect(page.locator(".converter")).toContainText("again.raw is converted.");
  await expect(page.locator(".converter-counts")).toContainText("Buses118Branches186");
});

test("says why a file cannot be converted", async ({ page }) => {
  await page.goto("/engineer/convert");
  await page.getByLabel("Network file to convert").setInputFiles({ name: "old.raw", mimeType: "text/plain", buffer: Buffer.from("0,100,28\n\n\n1,'A',400,3\n0\n") });
  await expect(page.locator(".converter .notice.bad")).toContainText("version 28");
});

test("says that a PSS/E file is cut off", async ({ page }) => {
  await page.goto("/engineer/convert");
  const whole = await readFile(RAW, "utf8");
  await page.getByLabel("Network file to convert").setInputFiles({ name: "cut.raw", mimeType: "text/plain", buffer: Buffer.from(whole.slice(0, whole.search(/0 ?\/ ?END OF TRANSFORMER/i))) });
  await expect(page.getByText("The file may be cut off")).toBeVisible();
  await expect(page.getByText(/it stops in: the TRANSFORMER data/).first()).toBeVisible();
});

test("an example shows what the converter does, for who has no file at hand", async ({ page }) => {
  await page.goto("/engineer/convert");
  await page.getByRole("button", { name: "IEEE 118-bus system (.raw)" }).click();
  await expect(page.locator(".converter-counts")).toContainText("Buses118Branches186");
  await page.getByText("Look at the MATPOWER case").click();
  await expect(page.locator(".converter-preview pre")).toContainText("mpc.baseMVA = 100");
  await page.getByRole("button", { name: "IEEE 14-bus system (.m)" }).click();
  await expect(page.locator(".converter-counts")).toContainText("Buses14Branches20");
  await expect(page.locator(".converter-preview")).toContainText("Look at the PSS/E file");
});

test("converts a pandapower net, and says what has no counterpart", async ({ page }) => {
  await page.goto("/engineer/convert");
  const net = await readFile(path.join(ROOT, "crates/openflux-io/tests/data/pandapower_net.json"), "utf8");
  const input = page.getByLabel("Network file to convert");
  await input.setInputFiles({ name: "net.json", mimeType: "application/json", buffer: Buffer.from(net) });
  await expect(page.locator(".converter")).toContainText("net.json is converted.");
  await expect(page.locator(".converter-counts")).toContainText("Buses14");
  await page.getByRole("button", { name: "Solve it in the Grid workbench" }).click();
  await expect(page.getByText(/converged/i).first()).toBeVisible();
  await page.goto("/engineer/convert");
  await input.setInputFiles({ name: "old.json", mimeType: "application/json", buffer: Buffer.from('{"bus":{"vn_kv":{"0":110}},"ext_grid":{"bus":{"0":0}}}') });
  await expect(page.locator(".converter .notice.bad")).toContainText("save it again with pandapower.to_json");
});

test("reads a test case in the IEEE Common Data Format", async ({ page }) => {
  await page.goto("/engineer/convert");
  const cdf = [
    " 26/12/26 OPENFLUX TESTS        100.0 2026 W TWO INVENTED BUSES",
    "BUS DATA FOLLOWS                             2 ITEMS",
    "   1 North  HV     1  1  3 1.0200   0.00     0.00     0.00    50.00    5.00  110.00 1.0200    0.00    0.00  0.0000  0.0000    0    1",
    "   2 South  HV     1  1  0 1.0000  -3.00    50.00    10.00     0.00    0.00  110.00 0.0000    0.00    0.00  0.0000  0.0000    0    2",
    "-999",
    "BRANCH DATA FOLLOWS                          1 ITEMS",
    "   1    2  1  1 1 0  0.010000  0.100000   0.02000     0     0     0    0 0  0.0000    0.00 0.0000 0.0000 .00000  0.0000 0.0000     1",
    "-999",
  ].join("\n");
  await page.getByLabel("Network file to convert").setInputFiles({ name: "two.txt", mimeType: "text/plain", buffer: Buffer.from(cdf) });
  await expect(page.locator(".converter-counts")).toContainText("Buses2Branches1");
  await expect(page.locator(".converter-preview")).toContainText("Look at the MATPOWER case");
  await page.getByRole("button", { name: "Solve it in the Grid workbench" }).click();
  await expect(page.locator(".inspector")).toContainText("converged");
});
