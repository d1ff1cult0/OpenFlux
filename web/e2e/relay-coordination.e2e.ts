import { expect, test } from "./fixtures";

test("the time multiplier of an overcurrent relay behind another", async ({ page }) => {
  await page.goto("/engineer/relay-coordination");
  const out = page.getByRole("group", { name: "Relays: results" });
  // 0.1 x 0.14 / (20^0.02 - 1) = 0.227 s; (0.227 + 0.3) / 2.971 = 0.177.
  await expect(out.locator("dl")).toContainText("0.18");
  await expect(out.locator("dl")).toContainText("0.227 s");
  await expect(out.getByRole("img", { name: /^Trip time against current/ })).toBeVisible();
  // A steep curve before a flat one: the margin is smallest at a smaller current.
  await page.getByLabel("Curve of relay 1").selectOption("IEC extremely inverse");
  await page.getByLabel("Time multiplier").fill("1");
  await expect(out).toContainText("come closer at a smaller current");
  await page.getByLabel("Pick-up current of relay 2").fill("100");
  await expect(out.getByRole("alert")).toContainText("must not pick up before relay 1");
});
