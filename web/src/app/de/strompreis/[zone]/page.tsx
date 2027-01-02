import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { ZonePrices, zonePricesMetadata } from "@/components/ZonePrices";
import { meantPath, zoneIn } from "@/platform/priceLang";

type Props = { params: Promise<{ zone: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const zone = zoneIn("de", (await params).zone);
  return zone ? zonePricesMetadata("de", zone) : { title: "Page not found" };
}

export default async function ZonePricesPage({ params }: Props) {
  const name = (await params).zone;
  const zone = zoneIn("de", name);
  if (!zone) {
    const meant = meantPath("de", name);
    if (meant) permanentRedirect(meant);
    notFound();
  }
  return <ZonePrices lang="de" zone={zone} />;
}
