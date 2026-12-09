import type { Metadata } from "next";
import { MarketsView } from "@/views/Markets";

export const metadata: Metadata = { title: "Market explorer" };

export default function Page() {
  return <MarketsView />;
}
