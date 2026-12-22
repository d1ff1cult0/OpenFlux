#!/usr/bin/env node
/**
 * Tells the search engines behind https://www.indexnow.org (Bing, Yandex, Seznam and
 * others; not Google) which pages there are, after a deployment with new pages:
 *
 *   node scripts/indexnow.mjs https://openflux.eu
 *
 * It sends the addresses of the public sitemap and nothing else. The key only shows
 * that the sender can put a file on the site; it is public, in public/<key>.txt.
 */
const KEY = "cab6b1b1d930f847bc5d98eb6be531b2";
const site = new URL(process.argv[2] ?? "").origin;
const sitemap = await (await fetch(`${site}/sitemap.xml`)).text();
const urlList = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
if (!urlList.length) throw new Error("the sitemap is empty");
if ((await (await fetch(`${site}/${KEY}.txt`)).text()).trim() !== KEY) throw new Error("the key file is not on the site");
const res = await fetch("https://api.indexnow.org/indexnow", {
  method: "POST",
  headers: { "content-type": "application/json; charset=utf-8" },
  body: JSON.stringify({ host: new URL(site).host, key: KEY, keyLocation: `${site}/${KEY}.txt`, urlList }),
});
console.log(`${urlList.length} addresses: HTTP ${res.status} ${await res.text()}`);
if (!res.ok) process.exit(1);
