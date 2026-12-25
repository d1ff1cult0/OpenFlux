#!/usr/bin/env node
/**
 * Records the moving picture of the README (public/screens/workbench-demo.gif) from a running
 * server; needs ffmpeg. npm start, then: node scripts/demo.mjs [base URL, default http://localhost:3000]
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

const BASE = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");
const FPS = 10;
const folder = mkdtempSync(path.join(os.tmpdir(), "openflux-demo-"));
const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
try {
  const page = await browser.newPage({ viewport: { width: 1180, height: 740 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
  await page.goto(`${BASE}/engineer/grid?case=pglib_case14_ieee`);
  await page.locator(".inspector").getByText("converged", { exact: true }).waitFor();
  await page.waitForTimeout(3000);
  // The browser does not draw a pointer in a picture.
  await page.evaluate(() => {
    const p = document.createElement("div");
    p.id = "pointer";
    p.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M3 2l14 9-6 1.4L8 19z" fill="#16202a" stroke="#fff" stroke-width="1.4"/></svg>';
    p.style.cssText = "position:fixed;left:0;top:0;z-index:9999;pointer-events:none";
    document.body.append(p);
  });

  let frames = 0;
  let at = { x: 640, y: 420 };
  const shoot = async (count = 1) => {
    for (let i = 0; i < count; i++) await page.screenshot({ path: path.join(folder, `${String(frames++).padStart(4, "0")}.png`) });
  };
  const point = async ({ x, y }) => {
    await page.evaluate(([x, y]) => (document.getElementById("pointer").style.transform = `translate(${x - 3}px,${y - 2}px)`), [x, y]);
    await page.mouse.move(x, y);
  };
  const go = async (to, steps = 7) => {
    const from = at;
    for (let i = 1; i <= steps; i++) {
      const k = (1 - Math.cos((Math.PI * i) / steps)) / 2;
      at = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
      await point(at);
      await shoot();
    }
  };
  const middle = async (locator) => {
    const b = await locator.boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };

  await point(at);
  await shoot(12);
  // More load, and back.
  const load = page.getByRole("slider", { name: /load/i }).first();
  const box = await load.boundingBox();
  const [low, high, now] = await load.evaluate((e) => [Number(e.min), Number(e.max), Number(e.value)]);
  const spot = (v) => ({ x: box.x + 8 + ((box.width - 16) * (v - low)) / (high - low), y: box.y + box.height / 2 });
  await go(spot(now));
  const slide = async (v) => {
    at = spot(v);
    await point(at);
    await load.fill(String(Number(v.toFixed(2))));
    await page.waitForTimeout(120);
    await shoot();
  };
  const step = (high - low) / 40;
  const top = now + 14 * step;
  for (let v = now; v <= top; v += step) await slide(v);
  await shoot(10);
  for (let v = top; v >= now; v -= 2 * step) await slide(v);
  await slide(now);
  await shoot(5);
  // Lose a line, and look at what that does.
  await go(await middle(page.getByRole("tab", { name: "Branches" })));
  await page.getByRole("tab", { name: "Branches" }).click();
  await shoot(4);
  const row = page.getByRole("button", { name: "Select branch 1 (1–2)" });
  await go(await middle(row));
  await row.click();
  await shoot(5);
  const out = page.getByRole("button", { name: "Take out of service" }).first();
  await go(await middle(out));
  await out.click();
  await page.waitForTimeout(300);
  await shoot(8);
  // Back to the summary, which compares with before.
  await go({ x: 1000, y: 480 }, 5);
  const inspector = page.locator(".inspector");
  for (let top = await inspector.evaluate((e) => e.scrollTop); top > 0; top -= 60) {
    await inspector.evaluate((e, y) => (e.scrollTop = y), top - 60);
    await shoot();
  }
  await shoot(30);

  const gif = new URL("../public/screens/workbench-demo.gif", import.meta.url).pathname;
  const filter = "scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle";
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", path.join(folder, "%04d.png"), "-filter_complex", filter, gif]);
  console.log(`${gif}, ${frames} frames`);
} finally {
  await browser.close();
  rmSync(folder, { recursive: true });
}
