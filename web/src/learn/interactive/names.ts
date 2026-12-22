/** Names of the interactive lesson components (the registry in ./index.tsx must cover exactly these). */
export const INTERACTIVE_NAMES = ["per-unit", "three-phase", "power-flow", "pv-curve", "newton-map", "shared-connection"] as const;
export type InteractiveName = (typeof INTERACTIVE_NAMES)[number];
