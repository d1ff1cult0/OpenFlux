import { engineRequest } from "@/platform/engineApi";
import { preflight } from "@/platform/publicApi";

/** POST /api/v1/balance with an openflux.balance-request v0 body. */
export async function POST(req: Request) {
  return engineRequest(req, "/v0/balance");
}

export const OPTIONS = preflight;
