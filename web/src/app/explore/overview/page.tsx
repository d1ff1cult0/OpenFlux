import type { Metadata } from "next";
import { pageMetadata } from "@/site";
import { OverviewView } from "@/views/Overview";

export const metadata: Metadata = pageMetadata("/explore/overview");

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <OverviewView query={await searchParams} />;
}
