import { describe, expect, it } from "vitest";
import { embedCode, fragmentOf } from "./embed";

describe("code for another page", () => {
  it("shows a library case with its load", () => {
    expect(embedCode({ site: "https://x.eu", caseId: "a", title: "A", query: "out=1&load=1.1" })).toContain('src="https://x.eu/embed/a?out=1&amp;load=1.1" title="A, interactive power flow"');
  });
  it("has a network of one's own in it", () => {
    const fragment = fragmentOf("https://openflux.eu/engineer/grid#network=ab-_9&at=1_-2\n")!;
    expect(fragment).toBe("network=ab-_9&at=1_-2");
    expect(embedCode({ site: "https://x.eu", fragment, title: "My network", query: "load=1.1" })).toContain('src="https://x.eu/embed/own?load=1.1#network=ab-_9&amp;at=1_-2"');
  });
  it("takes nothing else from a link", () => {
    for (const bad of ["", "https://openflux.eu/engineer/grid?case=a", '#network=a"onload=x', "#network=", "#network=ab&at=1&x=2"]) expect(fragmentOf(bad)).toBeNull();
  });
});
