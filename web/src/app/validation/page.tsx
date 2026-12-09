import type { Metadata } from "next";
import { ValidationView } from "@/views/Validation";

export const metadata: Metadata = { title: "Validation & benchmarks" };

export default function Page() {
  return <ValidationView />;
}
