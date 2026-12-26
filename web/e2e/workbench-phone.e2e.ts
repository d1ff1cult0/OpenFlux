import { expect, test } from "playwright/test";

test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });

test("on a phone a tapped bus is described on the diagram, and Details leads to its values", async ({ page }) => {
  await page.goto("/engineer/grid?case=pglib_case14_ieee");
  await expect(page.getByText("converged", { exact: true })).toBeVisible();
  await expect(page.getByText("Pinch to zoom")).toBeVisible();
  await expect(page.getByText("Scroll to zoom")).toBeHidden();

  // The place of a bus depends on the drawing, so tap on a grid until one is hit.
  const box = (await page.locator(".canvas-area canvas").boundingBox())!;
  const note = page.locator(".canvas-note", { hasText: /^Bus \d+/ });
  for (let y = 80; y < box.height - 110 && !(await note.count()); y += 14)
    for (let x = 14; x < box.width && !(await note.count()); x += 14) await page.touchscreen.tap(box.x + x, box.y + y);
  await expect(note).toBeVisible();
  // One row, above the diagram.
  expect((await note.boundingBox())!.height).toBeLessThan(50);

  await note.getByRole("link", { name: "Details" }).tap();
  await expect(page.getByRole("button", { name: "Add connected bus" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Selection" })).toBeInViewport({ ratio: 0.9 });
  await page.getByRole("link", { name: "Diagram", exact: true }).tap();
  await expect(note).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Add connected bus" }).tap();
  await expect(page.getByText(/Modified: 1 edit/)).toBeAttached();
});
