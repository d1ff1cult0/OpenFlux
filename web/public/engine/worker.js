// OpenFlux engine worker: runs the Rust power-flow engine (WebAssembly) off
// the main thread. Protocol: {id, op, ...} -> {id, ok, result | error, ms}.
// The page asks for this file with the version of the engine in the address, and the other
// two files get the same one: a cache on the way must not combine files of two builds.
const { search } = new URL(import.meta.url);

const ready = import(`./openflux_wasm.js${search}`).then(async (engine) => {
  await engine.default({ module_or_path: new URL(`./openflux_wasm_bg.wasm${search}`, import.meta.url) });
  return engine;
});

self.onmessage = async (e) => {
  const { id, op } = e.data;
  try {
    const { solvePowerflow, diagnosePowerflow, solveContinuation, screenOutages, connectionCapacity, importNetwork, exportMatpower, exportPsse, balanceGeneration, solveSeries, seriesStep, engineVersion } = await ready;
    const t0 = performance.now();
    let result;
    if (op === "version") result = engineVersion();
    else if (op === "solve") result = JSON.parse(solvePowerflow(JSON.stringify(e.data.request)));
    else if (op === "diagnose") result = JSON.parse(diagnosePowerflow(JSON.stringify(e.data.request)));
    else if (op === "continuation") result = JSON.parse(solveContinuation(JSON.stringify(e.data.request)));
    else if (op === "screen") result = JSON.parse(screenOutages(JSON.stringify(e.data.request)));
    else if (op === "capacity") result = JSON.parse(connectionCapacity(JSON.stringify(e.data.request)));
    else if (op === "balance") result = JSON.parse(balanceGeneration(JSON.stringify(e.data.request)));
    else if (op === "series") result = JSON.parse(solveSeries(JSON.stringify(e.data.request)));
    else if (op === "series-step") result = JSON.parse(seriesStep(JSON.stringify(e.data.request)));
    else if (op === "import") result = JSON.parse(importNetwork(e.data.text, e.data.fileName));
    else if (op === "matpower") result = JSON.parse(exportMatpower(JSON.stringify(e.data.network), e.data.comment));
    else if (op === "psse") result = JSON.parse(exportPsse(JSON.stringify(e.data.network), e.data.comment));
    else throw new Error(`unknown op ${op}`);
    self.postMessage({ id, ok: true, result, ms: performance.now() - t0 });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.message ? err.message : err) });
  }
};
