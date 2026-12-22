import { computeLayout, type Layout, type LayoutInput } from "./forceLayout";

export type { Layout };

/** Up to this many buses the layout takes a few hundredths of a second. */
const SMALL = 300;

/**
 * Positions of the buses: at once for a small network, or else from a Web Worker, as 10,000
 * buses take several seconds. Aborting `signal` stops the worker; the promise then never settles.
 */
export function layoutNetwork(net: LayoutInput, signal: AbortSignal): Layout | Promise<Layout> {
  if (net.buses.length <= SMALL || typeof Worker === "undefined") return computeLayout(net);
  return new Promise((resolve) => {
    const worker = new Worker(new URL("./layout.worker.ts", import.meta.url), { type: "module" });
    signal.addEventListener("abort", () => worker.terminate());
    worker.onmessage = (e: MessageEvent<Layout>) => {
      worker.terminate();
      resolve(e.data);
    };
    worker.onerror = () => {
      worker.terminate();
      if (!signal.aborted) resolve(computeLayout(net));
    };
    // Only what the layout reads.
    worker.postMessage({
      buses: net.buses.map(({ id }) => ({ id })),
      branches: net.branches.map(({ from, to, kind }) => ({ from, to, kind })),
    });
  });
}
