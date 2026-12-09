import { cacheStats } from "@/platform/cache";
import { ingestStatus } from "@/platform/ingest";
import { dataMode, ENTSOE_FREE_REUSE } from "@/platform/licensing";
import { entsoeConfigured } from "@/platform/sources/entsoe";

/** GET /api/sources — data mode, connector status and licence policy. */
export async function GET() {
  return Response.json(
    {
      dataMode: dataMode(),
      entsoe: { configured: entsoeConfigured(), freeReuseAllowlist: ENTSOE_FREE_REUSE },
      cache: cacheStats(),
      ingestion: ingestStatus,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
