import { engineRequest } from "@/platform/engineApi";
import { preflight } from "@/platform/publicApi";

/** POST /api/v1/powerflow with an openflux.powerflow-request v0 body. */
export async function POST(req: Request) {
  return engineRequest(req, "/v0/powerflow");
}

export const OPTIONS = preflight;
