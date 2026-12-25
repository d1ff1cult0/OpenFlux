import { cacheStats, hostOutages } from "@/platform/cache";
import { ingestStatus } from "@/platform/ingest";
import { dataMode, ENTSOE_FREE_REUSE } from "@/platform/licensing";
import { entsoeConfigured } from "@/platform/sources/entsoe";

/** GET /api/sources: data mode, connector status and licence policy. */
export async function GET() {
  return Response.json(
    {
      dataMode: dataMode(),
      entsoe: { configured: entsoeConfigured(), freeReuseAllowlist: ENTSOE_FREE_REUSE },
      cache: cacheStats(),
      ingestion: ingestStatus,
      // Without the error text, which can hold the address of the request.
      notAnswering: hostOutages().map(({ host, since }) => ({ host, since: new Date(since).toISOString() })),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
