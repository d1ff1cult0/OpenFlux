import type { Metadata } from "next";
import { GridWorkbenchView } from "@/views/GridWorkbench";

export const metadata: Metadata = { title: "Grid workbench" };

export default function Page() {
  return <GridWorkbenchView />;
}
