import { expect, test } from "./fixtures";

test("the per-unit calculator follows the datasheet and says what is wrong", async ({ page }) => {
  await page.goto("/engineer/per-unit");
  const line = page.getByRole("group", { name: "Line: values" });
  const result = page.getByRole("group", { name: "Line: results" });
  await expect(result).toContainText("0.19339 pu");
  await line.getByLabel("Parallel circuits").fill("2");
  await expect(result).toContainText("0.096694 pu");
  await expect(result.getByLabel("Code: the line for MATPOWER")).toContainText("1 2 0.0297521 0.0966942 0.0410543 245.78");
  await line.getByLabel("Length").fill("500");
  await expect(result).toContainText("Exact at the ends of the line");
  await line.getByLabel("Length").fill("");
  await expect(result.getByRole("alert")).toHaveText("Length must be a number above 0.");

  const transformer = page.getByRole("group", { name: "Transformer: values" });
  const values = page.getByRole("group", { name: "Transformer: results" });
  await transformer.getByLabel("Tap steps from neutral").fill("3");
  await expect(values).toContainText("1.033");
  await transformer.getByLabel("Load losses", { exact: true }).fill("9000");
  await expect(values.getByRole("alert")).toContainText("at least 22.5 %");
});
