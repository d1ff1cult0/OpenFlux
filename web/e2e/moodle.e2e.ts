import fs from "node:fs";
import { expect, test } from "./fixtures";

test("the practice problems can be saved as a question bank for Moodle", async ({ page }) => {
  await page.goto("/teach#moodle");
  const form = page.locator(".moodle-maker");
  await form.getByLabel("Synchronous generators").check();
  await form.getByLabel("Variants of each").fill("4");
  const saved = page.waitForEvent("download");
  await form.getByRole("button", { name: "Download for Moodle" }).click();
  const file = await saved;
  expect(file.suggestedFilename()).toBe("openflux-moodle.xml");
  await expect(form.getByRole("status")).toHaveText("Saved 12 questions as openflux-moodle.xml.");
  const text = fs.readFileSync(await file.path(), "utf8");
  // Well-formed, with a category for each of the three kinds.
  const counts = await page.evaluate((xml) => {
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    return [doc.querySelectorAll("parsererror").length, doc.querySelectorAll('question[type="category"]').length, doc.querySelectorAll('question[type="cloze"]').length];
  }, text);
  expect(counts).toEqual([0, 3, 12]);
  // A whole subject at once.
  await form.getByRole("button", { name: "Select all" }).click();
  await form.getByRole("button", { name: "Select none" }).click();
  await form.getByRole("checkbox", { name: "Faults and protection" }).check();
  await expect(form.locator("input[type=checkbox]:checked")).toHaveCount(5);
  await form.getByLabel("Faults to ground").uncheck();
  await expect(form.getByRole("checkbox", { name: "Faults and protection" })).toHaveJSProperty("indeterminate", true);
  await form.getByRole("button", { name: "Select all" }).click();
  await form.getByRole("button", { name: "Select none" }).click();
  await expect(form.getByRole("button", { name: "Download for Moodle" })).toBeDisabled();
});
