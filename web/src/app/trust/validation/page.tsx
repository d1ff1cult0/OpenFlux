import type { Metadata } from "next";
import { report } from "@/platform/reports";
import { pageMetadata } from "@/site";
import { ValidationView, type Bench, type Report } from "@/views/Validation";

export const metadata: Metadata = pageMetadata("/trust/validation");

export default function Page() {
  return <ValidationView report={report<Report>("validation.json")} bench={report<Bench>("benchmarks.json")} />;
}
