/**
 * Draws the preview image of shared links, src/app/opengraph-image.png, from the
 * running site: its fonts and the live IEEE 14-bus network of the landing page.
 *
 *   SITE=http://127.0.0.1:3000 node scripts/social-card.mjs
 */
import { chromium } from "playwright";

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.goto(process.env.SITE ?? "http://127.0.0.1:3000", { waitUntil: "networkidle" });
await page.evaluate(() => {
  const network = [...document.querySelectorAll(".hero svg")].sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0];
  const card = document.createElement("div");
  card.style.cssText = "position:fixed;inset:0;z-index:9999;background:#16202a;color:#fff;display:flex;font-family:var(--font-sans,inherit)";
  card.innerHTML = `
    <div style="width:560px;padding:64px 0 56px 64px;display:flex;flex-direction:column;box-sizing:border-box">
      <div style="font-size:34px;font-weight:700;border-left:8px solid #e8b100;padding-left:16px">OpenFlux</div>
      <div style="font-size:58px;line-height:1.08;font-weight:700;font-stretch:78%;margin-top:64px">Power systems you can change and solve in your browser</div>
      <div style="font-size:25px;line-height:1.35;color:#c5cdd4;margin-top:auto">Power flow, outage screening, open European energy data. Open source.</div>
    </div>
    <div style="flex:1;margin:48px 48px 48px 44px;background:#fff;display:flex;align-items:center;justify-content:center;padding:16px"></div>`;
  const copy = network.cloneNode(true);
  copy.style.cssText = "width:100%;height:auto;color:#16202a";
  card.lastElementChild.append(copy);
  document.body.append(card);
});
await page.waitForTimeout(300);
await page.screenshot({ path: "src/app/opengraph-image.png" });
await browser.close();
