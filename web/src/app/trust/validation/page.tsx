import type { Metadata } from "next";
import { caseIndex } from "@/platform/caseLibrary";
import { report } from "@/platform/reports";
import { pageMetadata } from "@/site";
import { ValidationView, type Bench, type Report } from "@/views/Validation";

export const metadata: Metadata = pageMetadata("/trust/validation");

export default async function Page() {
  const names = Object.fromEntries((await caseIndex().catch(() => [])).map((c) => [c.id, c.description ?? c.name]));
  return <ValidationView report={report<Report>("validation.json")} bench={report<Bench>("benchmarks.json")} names={names} />;
}
