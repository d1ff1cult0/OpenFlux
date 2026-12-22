import type { Metadata } from "next";
import { Hub } from "@/components/Hub";
import { pageMetadata } from "@/site";

export const metadata: Metadata = pageMetadata("/explore");

export default function Page() {
  return (
    <Hub
      pillar="explore"
      intro="Open European electricity data, shown with its source, licence and data status. Prices, generation and flows come from public sources and are refreshed as they are published."
    />
  );
}
