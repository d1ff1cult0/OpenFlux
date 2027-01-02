import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { ZonePrices, zonePricesMetadata } from "@/components/ZonePrices";
import { meantPath, zoneIn } from "@/platform/priceLang";

type Props = { params: Promise<{ zone: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const zone = zoneIn("en", (await params).zone);
  return zone ? zonePricesMetadata("en", zone) : { title: "Page not found" };
}

export default async function ZonePricesPage({ params }: Props) {
  const name = (await params).zone;
  const zone = zoneIn("en", name);
  if (!zone) {
    const meant = meantPath("en", name);
    if (meant) permanentRedirect(meant);
    notFound();
  }
  return <ZonePrices lang="en" zone={zone} />;
}
