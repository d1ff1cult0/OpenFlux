import type { Metadata } from "next";
import { parseLabQuery } from "@/engine/lab";
import { pageMetadata } from "@/site";
import { SimulationLabView } from "@/views/SimulationLab";

export const metadata: Metadata = pageMetadata("/engineer/lab");

/** Query parameters: `case`, `experiment`, `method`, `direction`, `step`, `generation` and `balance=1` preselect; `run=1` also starts the experiment. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const one = (name: string) => [q[name]].flat()[0];
  return <SimulationLabView key={JSON.stringify(q)} initial={parseLabQuery(one)} autoRun={one("run") === "1"} />;
}
