import type { Metadata } from "next";
import { SimulationLabView } from "@/views/SimulationLab";

export const metadata: Metadata = { title: "Simulation lab" };

export default function Page() {
  return <SimulationLabView />;
}
