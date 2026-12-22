import type { Metadata } from "next";
import { Hub } from "@/components/Hub";
import { pageMetadata } from "@/site";

export const metadata: Metadata = pageMetadata("/trust");

export default function Page() {
  return (
    <Hub
      pillar="trust"
      intro="What the results are checked against, how fast the engine is, and under which licence each data source may be shown."
    />
  );
}
