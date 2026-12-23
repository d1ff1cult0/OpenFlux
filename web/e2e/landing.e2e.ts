import { expect, test } from "./fixtures";

test("the experiments on the landing page run", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Load the grid until it collapses" }).click();
  await expect(page.locator(".reading").filter({ hasText: "Critical bus" })).toContainText("38");

  await page.goto("/");
  await page.getByRole("link", { name: "Lose any two lines at once" }).click();
  await expect(page.locator(".reading").filter({ hasText: "Outages" })).toContainText("17,205", { timeout: 60_000 });

  await page.goto("/");
  await page.getByRole("link", { name: "Switch off a critical line" }).click();
  await expect(page.getByText("Modified: 1 edit(s)")).toBeVisible();
  // The number quoted on the landing page.
  await expect(page.locator(".inspector")).toContainText(/Overloads16/);
});

test("every page of the sitemap exists and describes itself", async ({ request, baseURL }) => {
  expect(await (await request.get("/robots.txt")).text()).toContain(`Sitemap: ${baseURL}/sitemap.xml`);
  const urls = [...(await (await request.get("/sitemap.xml")).text()).matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
  expect(urls).toContain(`${baseURL}/learn/power-flow-fundamentals/power-flow`);
  const descriptions = new Set<string>();
  const pictures = new Set<string>();
  for (const url of urls) {
    const res = await request.get(url);
    expect(res.status(), url).toBe(200);
    const html = await res.text();
    const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
    expect(description, url).toBeTruthy();
    descriptions.add(description!);
    // Links with a case or an experiment in them count for the page itself.
    expect(html.match(/<link rel="canonical" href="([^"]+)"/)?.[1].replace(/^https:\/\/[^/]+/, ""), url).toBe(url.slice(baseURL!.length).replace(/^\/$/, ""));
    for (const [, json] of html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)) expect(JSON.parse(json)["@context"], url).toBe("https://schema.org");
    // The picture of link previews: that of the site, a lesson or a network, or a screenshot of the tool.
    const picture = html.match(/<meta property="og:image" content="https:\/\/[^/"]+(\/[^"]*(?:opengraph-image|\/share-)[^"]*)"/)?.[1];
    expect(picture, url).toBeTruthy();
    pictures.add(picture!.replaceAll("&amp;", "&"));
  }
  expect(descriptions.size, "no two pages share a description").toBe(urls.length);
  for (const picture of [...pictures].filter((p) => p.includes("/share-"))) {
    const res = await request.get(picture);
    expect(res.headers()["content-type"], picture).toBe("image/jpeg");
  }
});
