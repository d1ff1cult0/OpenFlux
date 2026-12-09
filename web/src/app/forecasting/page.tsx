import type { Metadata } from "next";
import { ForecastingView } from "@/views/Forecasting";

export const metadata: Metadata = { title: "Forecasting lab" };

export default function Page() {
  return <ForecastingView />;
}
