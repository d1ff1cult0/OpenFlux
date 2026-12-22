import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cacheDir } from "./cache";
import { engineUrl, envNumber, envString } from "./env";
import { archiveMonths, refreshIntervalMs } from "./ingest";
import { forecastUrl } from "./sources/openMeteo";

afterEach(() => vi.unstubAllEnvs());

/** Every way of not setting a variable. */
const UNSET = [undefined, "", "  "];

describe("environment variables", () => {
  it.each(UNSET)("fall back to their defaults when set to %j", (value) => {
    for (const name of ["OPENFLUX_INGEST_INTERVAL_MS", "OPENFLUX_BACKFILL_MONTHS", "OPENFLUX_CACHE_DIR", "OPENFLUX_ENGINE_URL", "OPEN_METEO_BASE_URL"]) vi.stubEnv(name, value);
    expect(refreshIntervalMs()).toBe(15 * 60_000);
    expect(archiveMonths()).toBe(24);
    expect(cacheDir()).toBe(path.join(process.cwd(), "data", "cache"));
    expect(engineUrl()).toBe("http://127.0.0.1:8650");
    expect(forecastUrl()).toBe("https://api.open-meteo.com/v1/forecast");
  });

  it("are used when set", () => {
    vi.stubEnv("OPENFLUX_INGEST_INTERVAL_MS", "3600000");
    vi.stubEnv("OPENFLUX_BACKFILL_MONTHS", "0");
    vi.stubEnv("OPENFLUX_ENGINE_URL", " http://engine:8650 ");
    expect(refreshIntervalMs()).toBe(3_600_000);
    expect(archiveMonths()).toBe(0);
    expect(engineUrl()).toBe("http://engine:8650");
  });

  it("never make the ingestion loop faster than once a minute", () => {
    for (const v of ["0", "10", "-5"]) {
      vi.stubEnv("OPENFLUX_INGEST_INTERVAL_MS", v);
      expect(refreshIntervalMs()).toBe(60_000);
    }
    vi.stubEnv("OPENFLUX_INGEST_INTERVAL_MS", "often");
    expect(refreshIntervalMs()).toBe(15 * 60_000);
  });

  it("clamp numbers and trim strings", () => {
    vi.stubEnv("X_TEST", " 7 ");
    expect(envNumber("X_TEST", 1, 0, 5)).toBe(5);
    expect(envString("X_TEST", "d")).toBe("7");
  });
});
