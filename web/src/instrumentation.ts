/**
 * Server start hook: arranges the test networks for their pages, and launches scheduled ingestion (cache warming) in the
 * Node.js runtime. Disabled with OPENFLUX_INGEST=off. register() must not
 * block server start, so the loop runs detached.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.OPENFLUX_INGEST === "off") return;
  const { startIngestion } = await import("./platform/ingest");
  startIngestion();
  const { placeAll } = await import("./platform/casePlacing");
  void placeAll().catch((e) => console.error("[networks]", e));
}
