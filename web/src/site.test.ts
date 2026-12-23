import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { pageMetadata, PILLARS } from "./site";

describe("the site map", () => {
  it("has a picture for the link preview and the list of every tool", () => {
    const tools = PILLARS.find((p) => p.id === "engineer")!.items;
    const missing = tools.flatMap(({ href, within }) => {
      const preview = pageMetadata(href).openGraph!.images[0].url;
      return [preview, ...(within === "/engineer/install" ? [] : [`/screens/tool-${href.split("/").pop()}.webp`])].filter((file) => !existsSync(path.join(__dirname, "../public", file)));
    });
    expect(missing).toEqual([]);
  });
});
