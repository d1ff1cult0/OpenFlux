import type { Metadata } from "next";
import { pageMetadata } from "@/site";
import { MarketsView } from "@/views/Markets";

export const metadata: Metadata = pageMetadata("/explore/markets");

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <MarketsView query={await searchParams} />;
}
