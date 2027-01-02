import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// No network access: `fetch` is stubbed in every test and the SQLite store
// lives in a temporary directory. Each test uses its own host, because the
// client keeps per-host spacing state between calls.

type CacheModule = typeof import("./cache");
let cache: CacheModule;
let dir: string;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "openflux-cache-test-"));
  vi.stubEnv("OPENFLUX_CACHE_DIR", dir);
  vi.resetModules();
  cache = await import("./cache");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterAll(() => {
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

function stubFetch(...responses: (() => Response)[]) {
  let i = 0;
  const fn = vi.fn(async (url: string | URL | Request) => {
    void url;
    const make = responses[Math.min(i++, responses.length - 1)];
    return make();
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

function storedRows(): { key: string; body: string; expires_at: number | null }[] {
  const db = new DatabaseSync(path.join(dir, "responses.sqlite"), { readOnly: true });
  try {
    return db.prepare("SELECT key, body, expires_at FROM responses ORDER BY key").all() as {
      key: string;
      body: string;
      expires_at: number | null;
    }[];
  } finally {
    db.close();
  }
}

describe("cachedFetch", () => {
  it("fetches once and then serves the stored body from the cache", async () => {
    const fetch = stubFetch(() => new Response("first"));
    const a = await cache.cachedFetch("t1:key", "https://t1.example.invalid/data", 60_000);
    const b = await cache.cachedFetch("t1:key", "https://t1.example.invalid/data", 60_000);
    expect(a).toMatchObject({ body: "first", fromCache: false });
    expect(b).toMatchObject({ body: "first", fromCache: true, fetchedAt: a.fetchedAt });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("stores the caller's key, never the request URL with its secrets", async () => {
    const fetch = stubFetch(() => new Response("payload"));
    await cache.cachedFetch("t2:documentType=A44", "https://t2.example.invalid/api?securityToken=SECRET-TOKEN&documentType=A44", null);
    expect(String(fetch.mock.calls[0][0])).toContain("SECRET-TOKEN");
    const rows = storedRows();
    expect(rows.find((r) => r.key === "t2:documentType=A44")?.body).toBe("payload");
    expect(JSON.stringify(rows)).not.toContain("SECRET-TOKEN");
  });

  it("uses the key as the identity of an entry, not the URL", async () => {
    const fetch = stubFetch(
      () => new Response("one"),
      () => new Response("two"),
    );
    const url = "https://t3.example.invalid/same";
    expect((await cache.cachedFetch("t3:a", url, null)).body).toBe("one");
    expect((await cache.cachedFetch("t3:b", url, null)).body).toBe("two");
    expect((await cache.cachedFetch("t3:a", "https://t3.example.invalid/other", null)).body).toBe("one");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("answers with a recently expired entry at once and renews it behind the answer", async () => {
    const fetch = stubFetch(
      () => new Response("old"),
      () => new Response("new"),
    );
    const t = Date.now();
    await cache.cachedFetch("t9:key", "https://t9.example.invalid/", 1_000);
    const clock = vi.spyOn(Date, "now").mockReturnValue(t + 2_000);
    const r = await cache.cachedFetch("t9:key", "https://t9.example.invalid/", 1_000);
    expect(r).toMatchObject({ body: "old", fromCache: true });
    await vi.waitFor(() => expect(storedRows().find((x) => x.key === "t9:key")?.body).toBe("new"));
    expect(fetch).toHaveBeenCalledTimes(2);
    clock.mockReturnValue(t + 2_500);
    expect(await cache.cachedFetch("t9:key", "https://t9.example.invalid/", 1_000)).toMatchObject({ body: "new", fetchedAt: t + 2_000 });
  });

  it("does not show an entry that expired long ago", async () => {
    stubFetch(
      () => new Response("old"),
      () => new Response("new"),
    );
    const t = Date.now();
    await cache.cachedFetch("t10:key", "https://t10.example.invalid/", 1_000);
    vi.spyOn(Date, "now").mockReturnValue(t + 7 * 3_600_000);
    expect((await cache.cachedFetch("t10:key", "https://t10.example.invalid/", 1_000)).body).toBe("new");
  });

  it("lets only the first visitor wait for a host that does not answer", async () => {
    let answer: (r: Response) => void = () => {};
    stubFetch(() => new Response("old"));
    const t = Date.now();
    for (const key of ["t31:a", "t31:b"]) await cache.cachedFetch(key, "https://t31.example.invalid/", 1_000);
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))));
    vi.spyOn(Date, "now").mockReturnValue(t + 7 * 3_600_000);
    const ask = async (key: string) => {
      const from = performance.now();
      return { ...(await cache.cachedFetch(key, "https://t31.example.invalid/", 1_000)), waited: performance.now() - from };
    };
    const first = await ask("t31:a");
    expect(first.body).toBe("old");
    expect(first.waited).toBeGreaterThan(2_000);
    const second = await ask("t31:a");
    expect(second.body).toBe("old");
    expect(second.waited).toBeLessThan(500);
    // The late answer is stored all the same.
    answer(new Response("new"));
    await vi.waitFor(() => expect(storedRows().find((x) => x.key === "t31:a")?.body).toBe("new"));
  });

  it("refetches an entry after its TTL has passed, for the scheduled ingestion", async () => {
    const fetch = stubFetch(
      () => new Response("old"),
      () => new Response("new"),
    );
    const t = Date.now();
    await cache.cachedFetch("t4:key", "https://t4.example.invalid/", 1_000);
    vi.spyOn(Date, "now").mockReturnValue(t + 2_000);
    const r = await cache.waitForFresh(() => cache.cachedFetch("t4:key", "https://t4.example.invalid/", 1_000));
    expect(r).toMatchObject({ body: "new", fromCache: false });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(storedRows().find((x) => x.key === "t4:key")?.expires_at).toBe(t + 2_000 + 1_000);
  });

  it("never expires entries stored with a null TTL (historical data)", async () => {
    const fetch = stubFetch(() => new Response("history"));
    await cache.cachedFetch("t5:key", "https://t5.example.invalid/", null);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 365 * 86_400_000);
    const r = await cache.cachedFetch("t5:key", "https://t5.example.invalid/", null);
    expect(r).toMatchObject({ body: "history", fromCache: true });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(storedRows().find((x) => x.key === "t5:key")?.expires_at).toBeNull();
  });

  it("serves a stale entry with its original retrieval time when the upstream fails", async () => {
    stubFetch(
      () => new Response("stale"),
      () => new Response("not found", { status: 404 }),
    );
    const t = Date.now();
    const first = await cache.cachedFetch("t6:key", "https://t6.example.invalid/", 1_000);
    vi.spyOn(Date, "now").mockReturnValue(t + 10_000);
    const r = await cache.cachedFetch("t6:key", "https://t6.example.invalid/", 1_000);
    expect(r).toEqual({ body: "stale", fetchedAt: first.fetchedAt, fromCache: true });
  });

  it("does not keep a visitor waiting for a source that does not answer", async () => {
    stubFetch(() => new Response("old"));
    const t = Date.now();
    await cache.cachedFetch("t11:key", "https://t11.example.invalid/", 1_000);
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    vi.useFakeTimers({ now: t + 40 * 3_600_000 });
    try {
      const p = cache.cachedFetch("t11:key", "https://t11.example.invalid/", 1_000);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(await p).toEqual({ body: "old", fetchedAt: t, fromCache: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not let a visitor wait again when the last try failed", async () => {
    vi.useFakeTimers();
    try {
      const t = Date.now();
      stubFetch(() => new Response("stored"), () => new Response("down", { status: 503 }));
      await cache.cachedFetch("t20:key", "https://t20.example.invalid/", 1_000);
      vi.setSystemTime(t + 9 * 3_600_000);
      const first = cache.cachedFetch("t20:key", "https://t20.example.invalid/", 1_000);
      await vi.advanceTimersByTimeAsync(60_000); // the retries end, and the host counts as down
      expect((await first).body).toBe("stored");
      vi.setSystemTime(t + 10 * 3_600_000); // long enough to try again
      vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
      const before = Date.now();
      expect((await cache.cachedFetch("t20:key", "https://t20.example.invalid/", 1_000)).body).toBe("stored");
      expect(Date.now()).toBe(before);
      expect(fetch).toHaveBeenCalled(); // behind the answer
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves a host alone that keeps failing, and tries again later", async () => {
    const fetch = stubFetch(() => new Response("down", { status: 503 }));
    vi.useFakeTimers();
    try {
      const url = "https://t12.example.invalid/";
      const first = cache.cachedFetch("t12:a", url, 1_000);
      const failed = expect(first).rejects.toMatchObject({ status: 503 });
      await vi.advanceTimersByTimeAsync(10_000);
      await failed;
      expect(fetch).toHaveBeenCalledTimes(2); // one retry for a visitor
      await expect(cache.cachedFetch("t12:b", url, 1_000)).rejects.toMatchObject({ status: 503 });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(cache.hostOutages().map((o) => o.host)).toContain("t12.example.invalid");
      await vi.advanceTimersByTimeAsync(6 * 60_000);
      stubFetch(() => new Response("back"));
      expect((await cache.cachedFetch("t12:b", url, 1_000)).body).toBe("back");
      // The other dataset has still to answer.
      expect(cache.hostOutages().map((o) => o.host)).toContain("t12.example.invalid");
      const other = cache.cachedFetch("t12:a", url, 1_000);
      await vi.advanceTimersByTimeAsync(1_000);
      expect((await other).body).toBe("back");
      expect(cache.hostOutages().map((o) => o.host)).not.toContain("t12.example.invalid");
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits less for something not stored whose last try failed, and stores a late answer", async () => {
    vi.useFakeTimers();
    try {
      stubFetch(() => new Response("down", { status: 503 }));
      const ask = () => cache.cachedFetch("t21:key", "https://t21.example.invalid/", 60_000);
      const first = expect(ask()).rejects.toMatchObject({ status: 503 });
      await vi.advanceTimersByTimeAsync(10_000);
      await first;
      await vi.advanceTimersByTimeAsync(6 * 60_000); // it may be asked again
      vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => setTimeout(() => resolve(new Response("late")), 4_000))));
      const second = expect(ask()).rejects.toMatchObject({ status: 504 });
      await vi.advanceTimersByTimeAsync(2_600);
      await second;
      await vi.advanceTimersByTimeAsync(2_000);
      expect((await ask()).body).toBe("late");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the next visitor waiting less for a host that let the last one wait in vain, before its tries are over", async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => setTimeout(() => resolve(new Response("late")), 14_000))));
      const ask = (key: string) => cache.cachedFetch(`t23:${key}`, "https://t23.example.invalid/", 60_000);
      const first = expect(ask("a")).rejects.toMatchObject({ status: 504 });
      await vi.advanceTimersByTimeAsync(9_100);
      await first;
      const second = expect(ask("a")).rejects.toMatchObject({ status: 504 });
      await vi.advanceTimersByTimeAsync(2_600);
      await second;
      await vi.advanceTimersByTimeAsync(3_000);
      expect((await ask("a")).body).toBe("late");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not let a visitor wait long in the queue behind a dataset of the same host that failed", async () => {
    vi.useFakeTimers();
    try {
      const get = (what: string) => cache.cachedFetch(`t24:${what}`, `https://t24.example.invalid/${what}`, 60_000);
      stubFetch(() => new Response("down", { status: 503 }));
      const first = expect(get("be")).rejects.toMatchObject({ status: 503 });
      await vi.advanceTimersByTimeAsync(10_000);
      await first;
      await vi.advanceTimersByTimeAsync(6 * 60_000); // it may be asked again
      vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
      const page = Promise.allSettled(["be", "nl", "at", "ch", "cz"].map(get));
      await vi.advanceTimersByTimeAsync(1_100);
      expect((await page).map((r) => r.status)).toEqual(Array(5).fill("rejected"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("remembers after a restart what was down, until it answers", async () => {
    const shared = globalThis as { __openfluxOutages?: unknown };
    const before = shared.__openfluxOutages;
    const restart = async () => {
      shared.__openfluxOutages = undefined;
      vi.resetModules();
      return (await import("./cache")) as CacheModule;
    };
    vi.useFakeTimers();
    try {
      stubFetch(() => new Response("down", { status: 503 }));
      const first = expect(cache.cachedFetch("t22:key", "https://t22.example.invalid/", 1_000)).rejects.toMatchObject({ status: 503 });
      await vi.advanceTimersByTimeAsync(10_000);
      await first;
      const fetch = stubFetch(() => new Response("back"));
      let again = await restart();
      expect(again.lastAsked("t22:key")).toBeGreaterThan(again.lastAsked("t22:never"));
      await expect(again.cachedFetch("t22:key", "https://t22.example.invalid/", 1_000)).rejects.toMatchObject({ status: 503 });
      expect(fetch).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(6 * 60_000);
      expect((await again.cachedFetch("t22:key", "https://t22.example.invalid/", 1_000)).body).toBe("back");
      again = await restart();
      await again.cachedFetch("t22:key", "https://t22.example.invalid/", 1_000);
      expect(again.hostOutages().map((o) => o.host)).not.toContain("t22.example.invalid");
    } finally {
      vi.useRealTimers();
      shared.__openfluxOutages = before;
    }
  });

  it("lets the ingestion find out which datasets of a failing host still work, and visitors use those", async () => {
    const fetch = vi.fn(async (url: string) => (url.includes("be") ? new Response("down", { status: 504 }) : new Response("here")));
    vi.stubGlobal("fetch", fetch);
    vi.useFakeTimers();
    try {
      const get = (what: string, month: string) => cache.cachedFetch(`t14:${what}:month=${month}`, `https://t14.example.invalid/${what}/${month}`, 1_000);
      const be = expect(get("be", "1")).rejects.toMatchObject({ status: 504 });
      await vi.advanceTimersByTimeAsync(10_000);
      await be;
      fetch.mockClear();
      // A visitor does not wait for a host in trouble, and neither does anybody for the same dataset.
      await expect(get("de", "1")).rejects.toMatchObject({ status: 503 });
      await expect(cache.waitForFresh(() => get("be", "2"))).rejects.toMatchObject({ status: 503 });
      expect(fetch).not.toHaveBeenCalled();
      const probe = cache.waitForFresh(() => get("de", "1"));
      await vi.advanceTimersByTimeAsync(1_000);
      expect((await probe).body).toBe("here");
      const visitor = get("de", "2");
      await vi.advanceTimersByTimeAsync(1_000);
      expect((await visitor).body).toBe("here");
      // One try for a dataset that fails as well.
      fetch.mockClear();
      const failing = expect(cache.waitForFresh(() => get("be-flows", "1"))).rejects.toMatchObject({ status: 504 });
      await vi.advanceTimersByTimeAsync(1_000);
      await failing;
      expect(fetch).toHaveBeenCalledTimes(1);
      // It is known when each was asked, and that the one left alone was not asked again.
      expect(cache.lastAsked("t14:be-flows")).toBeGreaterThan(cache.lastAsked("t14:de"));
      const before = cache.lastAsked("t14:be-flows");
      await vi.advanceTimersByTimeAsync(1_000);
      await expect(cache.waitForFresh(() => get("be-flows", "2"))).rejects.toMatchObject({ status: 503 });
      expect(cache.lastAsked("t14:be-flows")).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not let requests in the queue wait one after the other for a host that fails", async () => {
    const fetch = vi.fn((url: string, { signal }: RequestInit) => new Promise<Response>((_, reject) => signal!.addEventListener("abort", () => reject(new Error(`no answer for ${url}`)))));
    vi.stubGlobal("fetch", fetch);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const c = new AbortController();
      setTimeout(() => c.abort(), ms);
      return c.signal;
    });
    vi.useFakeTimers();
    try {
      const all = Promise.allSettled(Array.from({ length: 12 }, (_, i) => cache.cachedFetch(`t16:${i}`, "https://t16.example.invalid/", 1_000)));
      await vi.advanceTimersByTimeAsync(9_000);
      expect((await all).every((r) => r.status === "rejected")).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(2); // as many as go at the same time
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves a host alone after four failures in a row, and goes on with the next four after a while", async () => {
    vi.useFakeTimers();
    try {
      const fetch = stubFetch(() => new Response("down", { status: 504 }));
      const round = async (from: number) => {
        for (let i = from; i < from + 6; i++) {
          const one = cache.waitForFresh(() => cache.cachedFetch(`t25:${i}`, "https://t25.example.invalid/", 1_000)).catch(() => null);
          await vi.advanceTimersByTimeAsync(i === 0 ? 70_000 : 1_000); // the first is tried several times
          await one;
        }
      };
      await round(0);
      const asked = [0, 1, 2, 3, 4, 5].filter((i) => cache.lastAsked(`t25:${i}`) > 0);
      expect(asked).toEqual([0, 1, 2, 3]);
      fetch.mockClear();
      await vi.advanceTimersByTimeAsync(6 * 60_000);
      await round(4);
      expect(fetch).toHaveBeenCalledTimes(4);
      expect(cache.lastAsked("t25:7")).toBeGreaterThan(0);
      expect(cache.lastAsked("t25:8")).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks nothing of a host that refuses requests, also not for another dataset", async () => {
    vi.useFakeTimers();
    try {
      const fetch = stubFetch(() => new Response("slow down", { status: 429 }));
      const first = expect(cache.cachedFetch("t15:a", "https://t15.example.invalid/", 1_000)).rejects.toMatchObject({ status: 429 });
      await vi.advanceTimersByTimeAsync(10_000);
      await first;
      fetch.mockClear();
      await expect(cache.waitForFresh(() => cache.cachedFetch("t15:b", "https://t15.example.invalid/", 1_000))).rejects.toMatchObject({ status: 503 });
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends one request, not twenty, when a page needs ten datasets of a host that refuses", async () => {
    vi.useFakeTimers();
    try {
      const fetch = stubFetch(() => new Response("slow down", { status: 429 }));
      const all = Promise.allSettled(Array.from({ length: 10 }, (_, i) => cache.cachedFetch(`t30:${i}`, "https://api.energy-charts.info/", 1_000)));
      await vi.advanceTimersByTimeAsync(30_000);
      expect((await all).every((r) => r.status === "rejected")).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves a host alone for as long as it asks with Retry-After", async () => {
    vi.useFakeTimers();
    try {
      const url = "https://t41.example.invalid/";
      const fetch = stubFetch(() => new Response("slow down", { status: 429, headers: { "Retry-After": "1200" } }));
      await expect(cache.waitForFresh(() => cache.cachedFetch("t41:a", url, 1_000))).rejects.toMatchObject({ status: 429 });
      await vi.advanceTimersByTimeAsync(19 * 60_000);
      await expect(cache.waitForFresh(() => cache.cachedFetch("t41:a", url, 1_000))).rejects.toMatchObject({ status: 503 });
      expect(fetch).toHaveBeenCalledTimes(1);
      stubFetch(() => new Response("back"));
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      expect((await cache.waitForFresh(() => cache.cachedFetch("t41:a", url, 1_000))).body).toBe("back");
    } finally {
      vi.useRealTimers();
    }
  });

  it("tells the scheduled ingestion that a renewal failed, also when an old copy is stored", async () => {
    stubFetch(
      () => new Response("old"),
      () => new Response("gone", { status: 404 }),
    );
    const t = Date.now();
    await cache.cachedFetch("t13:key", "https://t13.example.invalid/", 1_000);
    vi.spyOn(Date, "now").mockReturnValue(t + 2_000);
    await expect(cache.waitForFresh(() => cache.cachedFetch("t13:key", "https://t13.example.invalid/", 1_000))).rejects.toMatchObject({ status: 404 });
  });

  it("raises an UpstreamError when the upstream fails and nothing is cached", async () => {
    stubFetch(() => new Response("forbidden", { status: 403 }));
    const p = cache.cachedFetch("t7:key", "https://t7.example.invalid/", 1_000);
    await expect(p).rejects.toBeInstanceOf(cache.UpstreamError);
    await expect(p).rejects.toMatchObject({ status: 403 });
    expect(storedRows().some((x) => x.key === "t7:key")).toBe(false);
  });

  it("shares one upstream request between concurrent callers of the same key", async () => {
    const fetch = stubFetch(() => new Response("shared"));
    const [a, b] = await Promise.all([
      cache.cachedFetch("t8:key", "https://t8.example.invalid/", 1_000),
      cache.cachedFetch("t8:key", "https://t8.example.invalid/", 1_000),
    ]);
    expect(a.body).toBe("shared");
    expect(b.body).toBe("shared");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("ENTSO-E connector cache keys", () => {
  it("keep the security token out of the stored key", async () => {
    vi.stubEnv("ENTSOE_SECURITY_TOKEN", "TEST-TOKEN-NOT-REAL");
    const fetch = stubFetch(() => new Response("<Acknowledgement_MarketDocument/>"));
    const { entsoeActualLoad } = await import("./sources/entsoe");
    const start = Date.UTC(2025, 0, 30);
    await entsoeActualLoad("10YBE----------2", { start, end: start + 3 * 86_400_000 });
    expect(fetch).toHaveBeenCalledTimes(2); // two month chunks
    expect(String(fetch.mock.calls[0][0])).toContain("securityToken=TEST-TOKEN-NOT-REAL");
    const keys = storedRows()
      .map((r) => r.key)
      .filter((k) => k.startsWith("entsoe:"));
    expect(keys).toHaveLength(2);
    for (const k of keys) {
      expect(k).not.toContain("TEST-TOKEN-NOT-REAL");
      expect(k).not.toContain("securityToken");
      expect(k).toContain("documentType=A65");
    }
  });
});

describe("without requests", () => {
  it("answers from the store, however old, and fails for what is not there", async () => {
    const fetch = stubFetch(() => new Response("kept"));
    await cache.cachedFetch("store:a", "https://store.example/a", 0);
    const old = Date.now() + 90 * 86_400_000;
    vi.spyOn(Date, "now").mockReturnValue(old);
    expect((await cache.fromStore(() => cache.cachedFetch("store:a", "https://store.example/a", 0))).body).toBe("kept");
    await expect(cache.fromStore(() => cache.cachedFetch("store:b", "https://store.example/b", 0))).rejects.toThrow("not stored");
    vi.stubEnv("OPENFLUX_OFFLINE", "1");
    await expect(cache.cachedFetch("store:b", "https://store.example/b", 0)).rejects.toThrow("not stored");
    vi.stubEnv("OPENFLUX_OFFLINE", "");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
