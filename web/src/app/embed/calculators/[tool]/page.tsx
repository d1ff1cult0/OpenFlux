import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { PILLARS, SITE_URL } from "@/site";
import { DispatchTool } from "@/views/DispatchTool";
import { FactorsTool } from "@/views/FactorsTool";
import { FaultTool } from "@/views/FaultTool";
import { FrequencyTool } from "@/views/FrequencyTool";
import { GeneratorTool } from "@/views/GeneratorTool";
import { InductionMotorTool } from "@/views/InductionMotorTool";
import { LineGeometryTool } from "@/views/LineGeometryTool";
import { LineRatingTool } from "@/views/LineRatingTool";
import { LmpTool } from "@/views/LmpTool";
import { BaseCalculator, LineCalculator, TransformerCalculator } from "@/views/PerUnitTools";
import { PowerFactorTool } from "@/views/PowerFactorTool";
import { PvCurveTool } from "@/views/PvCurveTool";
import { RelayTool } from "@/views/RelayTool";
import { SagTensionTool } from "@/views/SagTensionTool";
import { StepsTool } from "@/views/StepsTool";
import { SupplyFaultTool } from "@/views/SupplyFaultTool";
import { SwingTool } from "@/views/SwingTool";
import { SymmetricalTool } from "@/views/SymmetricalTool";
import { LoadImpedanceCalculator, LoadPowerCalculator } from "@/views/ThreePhaseTool";
import { TransformerTestTool } from "@/views/TransformerTestTool";
import { TransmissionTool } from "@/views/TransmissionTool";
import { VoltageDropTool } from "@/views/VoltageDropTool";
import { YbusTool } from "@/views/YbusTool";

type Props = { params: Promise<{ tool: string }> };

/** The calculators by the last part of their address, with the class of their page. */
const TOOLS: Record<string, [className: string, tool: ReactNode]> = {
  "per-unit": [
    "per-unit-page",
    <>
      <h2>Line or cable</h2>
      <LineCalculator />
      <h2>Transformer</h2>
      <TransformerCalculator />
      <h2>Change of base</h2>
      <BaseCalculator />
    </>,
  ],
  "transformer-tests": ["per-unit-page transmission-page transformer-page", <TransformerTestTool key="t" />],
  "transmission-line": ["per-unit-page transmission-page", <TransmissionTool key="t" />],
  "line-rating": ["per-unit-page transmission-page", <LineRatingTool key="t" />],
  "sag-tension": ["per-unit-page transmission-page", <SagTensionTool key="t" />],
  "line-parameters": ["per-unit-page line-page", <LineGeometryTool key="t" />],
  "three-phase-power": [
    "per-unit-page transmission-page",
    <>
      <LoadPowerCalculator />
      <h2>From an impedance in star or delta</h2>
      <LoadImpedanceCalculator />
    </>,
  ],
  "voltage-drop": ["per-unit-page transmission-page", <VoltageDropTool key="t" />],
  "power-factor": ["per-unit-page transmission-page", <PowerFactorTool key="t" />],
  "symmetrical-components": ["per-unit-page transmission-page", <SymmetricalTool key="t" />],
  "transformer-short-circuit": ["per-unit-page transmission-page", <SupplyFaultTool key="t" />],
  "relay-coordination": ["per-unit-page transmission-page", <RelayTool key="t" />],
  "short-circuit": ["per-unit-page", <FaultTool key="t" />],
  "induction-motor": ["per-unit-page transmission-page", <InductionMotorTool key="t" />],
  "synchronous-generator": ["per-unit-page transmission-page", <GeneratorTool key="t" />],
  "frequency-control": ["per-unit-page transmission-page", <FrequencyTool key="t" />],
  "transient-stability": ["per-unit-page", <SwingTool key="t" />],
  "newton-raphson": ["per-unit-page", <StepsTool key="t" />],
  "y-bus": ["per-unit-page", <YbusTool key="t" />],
  "ptdf-lodf": ["per-unit-page", <FactorsTool key="t" />],
  "pv-curve": ["per-unit-page transmission-page", <PvCurveTool key="t" />],
  "economic-dispatch": ["per-unit-page", <DispatchTool key="t" />],
  "locational-prices": ["per-unit-page", <LmpTool key="t" />],
};

const find = (tool: string) => {
  const page = PILLARS.flatMap((p) => p.items).find((it) => it.href === `/engineer/${tool}` && it.within === "/engineer/calculators");
  return page && Object.hasOwn(TOOLS, tool) ? { page, className: TOOLS[tool][0], tool: TOOLS[tool][1] } : null;
};

export const dynamicParams = false;
export const generateStaticParams = () => Object.keys(TOOLS).map((tool) => ({ tool }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const found = find((await params).tool);
  if (!found) return { title: "Calculator not found" };
  // The page of the calculator is the one to find.
  return { title: found.page.label, robots: { index: false }, alternates: { canonical: found.page.href } };
}

/** One calculator for an iframe on another site. */
export default async function CalculatorEmbedPage({ params }: Props) {
  const found = find((await params).tool);
  if (!found) notFound();
  const { page, className, tool } = found;
  return (
    <article className={`calculator-embed ${className}`}>
      <h1>{page.label}</h1>
      {tool}
      <footer>
        <a href={`${SITE_URL}${page.href}`} target="_blank" rel="noopener">
          Method, formulas and practice at OpenFlux
        </a>
      </footer>
    </article>
  );
}
