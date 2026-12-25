import type { Metadata } from "next";
import { pageMetadata } from "@/site";
import { ForecastingView } from "@/views/Forecasting";

export const metadata: Metadata = pageMetadata("/engineer/forecasting");

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <ForecastingView query={await searchParams} />;
}
