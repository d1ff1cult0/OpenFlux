import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { ZonePrices, zonePricesMetadata } from "@/components/ZonePrices";
import { meantPath, zoneIn } from "@/platform/priceLang";

type Props = { params: Promise<{ zone: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const zone = zoneIn("nl", (await params).zone);
  return zone ? zonePricesMetadata("nl", zone) : { title: "Page not found" };
}

export default async function ZonePricesPage({ params }: Props) {
  const name = (await params).zone;
  const zone = zoneIn("nl", name);
  if (!zone) {
    const meant = meantPath("nl", name);
    if (meant) permanentRedirect(meant);
    notFound();
  }
  return <ZonePrices lang="nl" zone={zone} />;
}
