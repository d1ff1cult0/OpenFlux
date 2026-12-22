import fs from "node:fs";
import path from "node:path";
import { test as base, expect } from "playwright/test";

export { expect };

export const ROOT = path.resolve(__dirname, "..", "..");

export const readJson = (...parts: string[]) => JSON.parse(fs.readFileSync(path.join(...parts), "utf8"));

/** Every test also fails on an uncaught exception or a console error in the page. */
export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, provide) => {
      const problems: string[] = [];
      page.on("pageerror", (e) => problems.push(e.message));
      page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
      await provide(problems);
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});
