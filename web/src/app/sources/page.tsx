import type { Metadata } from "next";
import { SourcesView } from "@/views/Sources";

export const metadata: Metadata = { title: "Data sources & licences" };

export default function Page() {
  return <SourcesView />;
}
