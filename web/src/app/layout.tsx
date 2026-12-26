import type { Metadata } from "next";
import { preload } from "react-dom";
import "katex/dist/katex.min.css";
import "./globals.css";
import { DecimalComma } from "@/components/DecimalComma";
import { Shell } from "@/components/Shell";
import { SITE_URL } from "@/site";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "OpenFlux: power flow and power-system analysis in your browser", template: "%s · OpenFlux" },
  description:
    "Free and open source: solve load flows (AC power flow), screen N-1 outages and draw PV curves in your browser, learn the theory in an interactive course, and explore European electricity data.",
  openGraph: { type: "website", siteName: "OpenFlux" },
  twitter: { card: "summary_large_image" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Every page has it; without this the browser finds it only after the style sheet, and lines wrap anew when it comes.
  preload(new URL("./fonts/archivo-latin.woff2", import.meta.url).href, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  return (
    <html lang="en">
      <body>
        <DecimalComma />
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
