import type { Metadata } from "next";
import { OverviewView } from "@/views/Overview";

export const metadata: Metadata = { title: "Energy overview" };

export default function Page() {
  return <OverviewView />;
}
