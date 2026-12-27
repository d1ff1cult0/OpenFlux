import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ZonePrices, zonePricesMetadata } from "@/components/ZonePrices";
import { zoneIn } from "@/platform/priceLang";

type Props = { params: Promise<{ zone: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const zone = zoneIn("en", (await params).zone);
  return zone ? zonePricesMetadata("en", zone) : { title: "Page not found" };
}

export default async function ZonePricesPage({ params }: Props) {
  const zone = zoneIn("en", (await params).zone);
  if (!zone) notFound();
  return <ZonePrices lang="en" zone={zone} />;
}
