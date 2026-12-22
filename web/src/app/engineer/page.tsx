import type { Metadata } from "next";
import { Hub } from "@/components/Hub";
import { pageMetadata } from "@/site";

export const metadata: Metadata = pageMetadata("/engineer");

export default function Page() {
  return (
    <Hub
      pillar="engineer"
      intro="Tools built on the OpenFlux engine, a power-flow solver written in Rust and checked against PYPOWER. Networks run in your browser through WebAssembly and stay on your machine."
    />
  );
}
