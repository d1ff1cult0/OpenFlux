import type { Metadata } from "next";
import { pageMetadata } from "@/site";
import { OverviewView } from "@/views/Overview";

export const metadata: Metadata = pageMetadata("/explore/overview");

export default function Page() {
  return <OverviewView />;
}
