// OpenFlux engine worker: runs the Rust power-flow engine (WebAssembly) off
// the main thread. Protocol: {id, op, ...} -> {id, ok, result | error, ms}.
import init, { solvePowerflow, solveContinuation, matpowerToNetwork, engineVersion } from "./openflux_wasm.js";

const ready = init({ module_or_path: new URL("./openflux_wasm_bg.wasm", import.meta.url) });

self.onmessage = async (e) => {
  const { id, op } = e.data;
  try {
    await ready;
    const t0 = performance.now();
    let result;
    if (op === "version") result = engineVersion();
    else if (op === "solve") result = JSON.parse(solvePowerflow(JSON.stringify(e.data.request)));
    else if (op === "continuation") result = JSON.parse(solveContinuation(JSON.stringify(e.data.request)));
    else if (op === "solveMany") {
      // Batch of requests (contingency screening, sweeps): one round trip.
      result = e.data.requests.map((r) => {
        const s = performance.now();
        const out = JSON.parse(solvePowerflow(JSON.stringify(r)));
        out.wall_ms = performance.now() - s;
        return out;
      });
    } else if (op === "importMatpower") result = JSON.parse(matpowerToNetwork(e.data.text, e.data.name));
    else throw new Error(`unknown op ${op}`);
    self.postMessage({ id, ok: true, result, ms: performance.now() - t0 });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.message ? err.message : err) });
  }
};
