import type { Metadata } from "next";
import { pageMetadata } from "@/site";
import { SimulationLabView } from "@/views/SimulationLab";

export const metadata: Metadata = pageMetadata("/engineer/lab");

/** Query parameters, which the view reads itself: `case`, `experiment`, `method`, `direction`, `step`, `generation` and `balance=1` preselect; `connect` and `secure=1` belong to the connection capacity; `overload` is the loading above which a branch counts as overloaded; `run=1` also starts the experiment, `run=quick` only if it takes a moment; `from` names a network that another tool left in this tab, and `add`, `set` and `scale` hold the changes made to it (engine/current.ts). */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <SimulationLabView key={JSON.stringify(await searchParams)} />;
}
