import { expect, test } from "./fixtures";

test("an exercise goes to someone else in a link", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const copied = async () => {
    await page.getByRole("button", { name: "Copy link" }).click();
    await expect(page.getByText("Link copied")).toBeVisible();
    return page.evaluate(() => navigator.clipboard.readText());
  };
  await page.goto("/engineer/newton-raphson");
  const buses = page.getByLabel("Buses, in per unit");
  await buses.fill("5 slack 1.05\n7 PQ -0.4 -0.1");
  await page.getByRole("textbox", { name: "Lines and transformers" }).fill("7 5 0.01 0.03 0.2 0.95 -3");
  await page.getByRole("button", { name: "Gauss-Seidel" }).click();
  const link = await copied();
  await buses.fill("1 slack 1\n2 PQ 0 0");
  await page.goto("/about");
  await page.goto(link);
  await expect(buses).toHaveValue("5  slack  1.05\n7  PQ  -0.4  -0.1");
  await expect(page.getByRole("textbox", { name: "Lines and transformers" })).toHaveValue("7  5  0.01  0.03  0.2  0.95  -3");
  await expect(page.getByRole("button", { name: "Gauss-Seidel" })).toHaveAttribute("aria-pressed", "true");
  // Another link in the same tab.
  await page.getByRole("button", { name: "2 buses" }).click();
  const second = await copied();
  await page.getByRole("button", { name: "3-bus exercise" }).click();
  await page.goto(second);
  await expect(buses).toHaveValue("1  slack  1\n2  PQ  -0.5  -0.2");
  await page.goto(link);
  await expect(buses).toHaveValue("5  slack  1.05\n7  PQ  -0.4  -0.1");

  await page.goto("/engineer/ptdf-lodf");
  await page.getByRole("textbox", { name: "Lines and transformers" }).fill("1 2 0 0.1\n2 3 0 0.1\n1 3 0 0.2");
  await page.getByLabel("Slack bus").selectOption({ index: 1 });
  const chosen = await page.getByLabel("Slack bus").inputValue();
  const factors = await copied();
  await page.goto("/about");
  await page.goto(factors);
  await expect(page.getByRole("textbox", { name: "Lines and transformers" })).toHaveValue("1  2  0  0.1\n2  3  0  0.1\n1  3  0  0.2");
  await expect(page.getByLabel("Slack bus")).toHaveValue(chosen);
});
