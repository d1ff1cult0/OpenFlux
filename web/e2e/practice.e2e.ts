import { expect, test } from "./fixtures";
import { practiceSet, problemOf } from "../src/learn/practice";
import { TOPICS } from "../src/learn/practiceTopics";

test("practice problems check answers, name a mistake, and give a class the same numbers", async ({ page }) => {
  const [line] = practiceSet(12);
  await page.goto("/learn/practice?set=12");
  await expect(page.getByRole("heading", { name: "Set 12" })).toBeVisible();
  const problem = page.locator("#per-unit");
  await expect(problem.getByText("Worked solution")).toBeVisible();
  const base = problem.getByLabel("Base impedance");
  // The form is there before its script.
  await expect(async () => {
    await base.fill(String(line.ask[0].value / Math.sqrt(3)));
    await problem.getByRole("button", { name: "Check" }).click();
    await expect(problem).toContainText("there is no √3", { timeout: 500 });
  }).toPass({ timeout: 15_000 });
  // Nothing filled in, or no number, gets an answer too.
  await base.fill("");
  await problem.getByRole("button", { name: "Check" }).click();
  await expect(problem.getByRole("status")).toHaveText("Fill in an answer first.");
  await base.pressSequentially("-");
  await problem.getByRole("button", { name: "Check" }).click();
  await expect(problem).toContainText("This is not a number.");
  for (const a of line.ask) await problem.getByLabel(a.label).fill(a.value.toFixed(a.digits));
  await problem.getByRole("button", { name: "Check" }).click();
  await expect(problem.getByRole("status")).toHaveText("All right.");

  await page.getByRole("link", { name: "New numbers" }).click();
  await expect(page.getByRole("heading", { name: "Set 13" })).toBeVisible();
  await expect(base).toHaveValue("");
  await expect(page).toHaveURL(/set=13/);
  await page.getByRole("spinbutton", { name: "Set", exact: true }).fill("12");
  await page.getByRole("button", { name: "Open" }).click();
  await expect(page.getByRole("heading", { name: "Set 12" })).toBeVisible();
});

test("one kind of problem has a page with a worked example, and new numbers", async ({ page }) => {
  await page.goto("/learn/practice");
  await page.getByRole("navigation", { name: "One kind at a time" }).getByRole("link", { name: "The Y-bus matrix" }).click();
  await expect(page.getByRole("heading", { name: "Practice: the Y-bus matrix" })).toBeVisible();
  await expect(page.locator("#set-1").getByRole("heading", { name: "Solution" })).toBeVisible();
  const [, , third] = [1, 2, 3].map((set) => problemOf("y-bus", set));
  const problem = page.locator("#set-3");
  await expect(async () => {
    for (const a of third.ask) await problem.getByLabel(a.label).fill(a.value.toFixed(a.digits));
    await problem.getByRole("button", { name: "Check" }).click();
    await expect(problem.getByRole("status")).toHaveText("All right.", { timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await page.getByRole("link", { name: "New numbers" }).click();
  await expect(page.getByRole("heading", { name: "Problem 4 (set 10)" })).toBeVisible();
  expect((await page.request.get("/learn/practice/nothing")).status()).toBe(404);
});

test("a chapter ends with the practice problems that go with it", async ({ page }) => {
  await page.goto("/learn/power-flow-fundamentals/three-phase");
  await page.locator(".lesson-practice").getByRole("link", { name: "voltage along a line" }).click();
  await expect(page.getByRole("heading", { name: "Practice: voltage along a line" })).toBeVisible();
  await page.goto("/learn/power-flow-fundamentals/year-of-operation");
  await expect(page.getByRole("link", { name: "Next Exercises with solutions" })).toBeVisible();
  await expect(page.locator(".lesson-practice")).toBeHidden();
});

test("the formulas of every kind of problem can be read", async ({ request }) => {
  for (const { id } of TOPICS) expect(await (await request.get(`/learn/practice/${id}`)).text(), id).not.toContain("katex-error");
});

test("practice starts with one subject, leads to the next, and a shared set has everything", async ({ page }) => {
  await page.goto("/learn/practice");
  await expect(page.getByRole("heading", { name: "Set 1: lines and transformers" })).toBeVisible();
  expect(await page.locator(".problems > li").count()).toBeLessThan(6);
  await page.getByRole("link", { name: "Loads and voltage" }).click();
  await expect(page.getByRole("heading", { name: "Set 1: loads and voltage" })).toBeVisible();
  await page.getByRole("link", { name: `all ${TOPICS.length} problems` }).click();
  await expect(page.locator(".problems > li")).toHaveCount(TOPICS.length);
});

test("a set prints as a worksheet, and with its solutions as an answer key", async ({ page }) => {
  await page.goto("/learn/practice?set=12");
  const problems = page.locator(".problems > li");
  await expect(problems).toHaveCount(TOPICS.length);
  await expect(page.locator(".problems h4")).toHaveCount(0);
  await page.getByRole("link", { name: "the set with its solutions" }).click();
  await expect(page.getByRole("heading", { name: "Set 12, with solutions" })).toBeVisible();
  await expect(page.locator(".problems h4")).toHaveCount(TOPICS.length);
  // The same numbers as on the worksheet.
  await expect(problems.first()).toContainText("35 km");
  await page.getByRole("link", { name: "Without them" }).click();
  await expect(page.locator(".problems h4")).toHaveCount(0);
});

test("a set of one subject keeps to it", async ({ page }) => {
  await page.goto("/learn/practice?set=12");
  await page.getByLabel("Subject").selectOption({ label: "Machines and stability, 4" });
  await page.getByRole("button", { name: "Open" }).click();
  await expect(page.getByRole("heading", { name: "Set 12: machines and stability" })).toBeVisible();
  await expect(page.locator(".problems > li")).toHaveCount(4);
  await page.getByRole("link", { name: "New numbers" }).click();
  await expect(page.getByRole("heading", { name: "Set 13: machines and stability" })).toBeVisible();
  await page.getByRole("link", { name: "the set with its solutions" }).click();
  await expect(page.getByRole("heading", { name: "Set 13: machines and stability, with solutions" })).toBeVisible();
  await expect(page.locator(".problems h4")).toHaveCount(4);
});
