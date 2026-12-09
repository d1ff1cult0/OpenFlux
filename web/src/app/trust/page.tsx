import type { Metadata } from "next";
import { Hub } from "@/components/Hub";

export const metadata: Metadata = { title: "Trust" };

export default function Page() {
  return (
    <Hub
      pillar="trust"
      intro="What the results are checked against, how fast the engine is, and under which licence each data source may be shown."
    />
  );
}
