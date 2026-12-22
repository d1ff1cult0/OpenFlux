import type { Metadata } from "next";
import { pageMetadata } from "@/site";
import { ForecastingView } from "@/views/Forecasting";

export const metadata: Metadata = pageMetadata("/engineer/forecasting");

export default function Page() {
  return <ForecastingView />;
}
