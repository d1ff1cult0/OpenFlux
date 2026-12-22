import type { Metadata } from "next";
import "katex/dist/katex.min.css";
import "./globals.css";
import { Shell } from "@/components/Shell";
import { SITE_URL } from "@/site";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "OpenFlux: learn, explore and engineer energy systems", template: "%s · OpenFlux" },
  description:
    "Open-source platform for energy systems: interactive courses on power-system theory, open European electricity data, and a validated Rust power-flow engine that runs in your browser.",
  openGraph: { type: "website", siteName: "OpenFlux" },
  twitter: { card: "summary_large_image" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
