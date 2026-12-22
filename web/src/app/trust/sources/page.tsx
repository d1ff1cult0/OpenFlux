import type { Metadata } from "next";
import { pageMetadata } from "@/site";
import { SourcesView } from "@/views/Sources";

export const metadata: Metadata = pageMetadata("/trust/sources");

export default function Page() {
  return <SourcesView />;
}
