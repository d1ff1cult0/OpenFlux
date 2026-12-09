import type { Metadata } from "next";
import "./globals.css";
import { Shell } from "@/components/Shell";

export const metadata: Metadata = {
  title: { default: "OpenFlux — energy systems engineering", template: "%s · OpenFlux" },
  description:
    "Open-source platform to analyse, simulate and understand energy systems: European electricity market data, a validated Rust power-flow engine and reproducible experiments.",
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
