import type { Metadata } from "next";
import { pageMetadata } from "@/site";
import { MarketsView } from "@/views/Markets";

export const metadata: Metadata = pageMetadata("/explore/markets");

export default function Page() {
  return <MarketsView />;
}
