import type { Metadata } from "next";
import { pageMetadata } from "@/site";
import { ValidationView } from "@/views/Validation";

export const metadata: Metadata = pageMetadata("/trust/validation");

export default function Page() {
  return <ValidationView />;
}
