import type { Metadata } from "next";
import { OwnNetworkPlay } from "@/components/OwnNetworkPlay";
import { SITE_URL } from "@/site";

export const metadata: Metadata = { title: "Interactive power network", robots: { index: false }, alternates: { canonical: "/engineer/grid" } };

/** A network that is in the address itself, after "#", for an iframe on another site. The server does not get it. */
export default function Page() {
  return <OwnNetworkPlay site={SITE_URL} />;
}
