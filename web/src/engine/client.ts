"use client";

import { plan as capacityPlan } from "./capacity";
import { layoutOnMap, type Places } from "./coordinates";
import type { Layout } from "./forceLayout";
import { plan } from "./screening";
import type { BalanceResult, CapacityRequest, CapacityResult, ContinuationRequest, ContinuationResult, Diagnosis, NetworkDoc, Outage, PowerFlowRequest, PowerFlowResult, ScreeningRequest, ScreeningResult, SeriesRequest, SeriesResult } from "./types";

/**
 * Browser client for the OpenFlux engine. Runs the Rust engine compiled to
 * WebAssembly in a Web Worker. Without WebAssembly, power flows of library networks
 * are solved by the engine server (through the /api/engine proxy).
 */
type Answer<T> = { result: T; ms: number };
type Pending = { resolve: (v: Answer<unknown>) => void; reject: (e: Error) => void };

/** One Web Worker with its own engine; answers are matched to calls by id. */
class EngineWorker {
  private worker = new Worker(`/engine/worker.js?v=${process.env.NEXT_PUBLIC_ENGINE_VERSION}`, { type: "module" });
  private seq = 0;
  private pending = new Map<number, Pending>();

  constructor(onFailure?: () => void) {
    this.worker.onmessage = (e: MessageEvent) => {
      const p = this.pending.get(e.data.id);
      if (!p) return;
      this.pending.delete(e.data.id);
      if (e.data.ok) p.resolve({ result: e.data.result, ms: e.data.ms });
      else p.reject(new Error(e.data.error));
    };
    this.worker.onerror = () => {
      onFailure?.();
      this.stop("engine worker failed to load");
    };
  }

  call<T>(msg: Record<string, unknown>): Promise<Answer<T>> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as Pending["resolve"], reject });
      this.worker.postMessage({ id, ...msg });
    });
  }

  stop(reason = "stopped") {
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new Error(reason));
    this.pending.clear();
  }
}

let main: EngineWorker | null = null;
let workerFailed = false;

function getWorker(): EngineWorker | null {
  if (workerFailed || typeof Worker === "undefined" || typeof WebAssembly === "undefined") return null;
  try {
    main ??= new EngineWorker(() => {
      workerFailed = true;
      main = null;
    });
  } catch {
    workerFailed = true;
  }
  return main;
}

function call<T>(msg: Record<string, unknown>): Promise<Answer<T>> {
  const w = getWorker();
  return w ? w.call<T>(msg) : Promise.reject(new Error("WebAssembly engine unavailable"));
}

export type EngineLocation = "browser" | "server";

/**
 * Solves a power flow. Only with `library`, for a network from the case library, may the server do it
 * when the browser cannot: other networks never leave the browser, as the privacy notice says.
 */
export async function solve(request: PowerFlowRequest, { library = false } = {}): Promise<{ result: PowerFlowResult; ms: number; where: EngineLocation }> {
  try {
    const r = await call<PowerFlowResult>({ op: "solve", request });
    return { ...r, where: "browser" };
  } catch (e) {
    if (!workerFailed && getWorker()) throw e;
    if (!library) throw new Error("This browser cannot run the calculation engine (WebAssembly), and a network of your own is not sent to the server. Try another browser.");
    const t0 = performance.now();
    const res = await fetch("/api/engine/v0/powerflow", { method: "POST", body: JSON.stringify(request) });
    if (!res.ok && res.status !== 200) throw new Error(`engine server: HTTP ${res.status}`);
    return { result: (await res.json()) as PowerFlowResult, ms: performance.now() - t0, where: "server" };
  }
}

/** Why a power flow has no solution. It has a worker of its own, so that the next power flow need not wait; `signal` stops it. */
export async function diagnose(request: PowerFlowRequest, signal: AbortSignal): Promise<Diagnosis> {
  signal.throwIfAborted();
  const worker = new EngineWorker();
  const stop = () => worker.stop();
  signal.addEventListener("abort", stop);
  try {
    return (await worker.call<Diagnosis>({ op: "diagnose", request })).result;
  } finally {
    signal.removeEventListener("abort", stop);
    worker.stop();
  }
}

const processors = () => navigator.hardwareConcurrency || 2;

/**
 * Runs `count` power flows of a network in chunks on several workers. Resolves
 * when all are done or `signal` is aborted; the first error stops the rest.
 */
async function inChunks<T>({ workers, chunk }: { workers: number; chunk: number }, count: number, message: (from: number, to: number) => Record<string, unknown>, onPart: (part: T) => void, signal?: AbortSignal): Promise<void> {
  const first = getWorker();
  if (!first) throw new Error("WebAssembly engine unavailable");
  const extra = Array.from({ length: workers - 1 }, () => new EngineWorker());
  let next = 0;
  let failed = false;
  const run = async (w: EngineWorker) => {
    while (next < count && !failed && !signal?.aborted) {
      const from = next;
      next = Math.min(count, next + chunk);
      const { result } = await w.call<T>(message(from, next));
      if (failed || signal?.aborted) return;
      onPart(result);
    }
  };
  try {
    await Promise.all([first, ...extra].map(run));
  } finally {
    failed = true;
    for (const w of extra) w.stop();
  }
}

/**
 * Screens outages and reports each finished part. The parts arrive in any
 * order; every one is a complete screening-result document for its outages, so
 * all of them carry the same base case.
 */
export async function screenOutages(request: ScreeningRequest & { outages: Outage[] }, onPart: (part: ScreeningResult) => void, signal?: AbortSignal): Promise<void> {
  const { outages, ...base } = request;
  await inChunks<ScreeningResult>(
    plan(request.network.buses.length, outages.length, processors()),
    outages.length,
    (from, to) => ({ op: "screen", request: { ...base, outages: outages.slice(from, to) } }),
    (part) => {
      if (part.status !== "converged") throw new Error(`the base case has no solution (${part.status.replaceAll("_", " ")}): ${part.error?.message ?? "no details"}`);
      onPart(part);
    },
    signal,
  );
}

/** Finds how much can be connected at each of `buses` and reports each finished part, in any order. */
export async function connectionCapacity(request: CapacityRequest & { buses: number[] }, onPart: (part: CapacityResult) => void, signal?: AbortSignal): Promise<void> {
  const { buses, network } = request;
  await inChunks<CapacityResult>(
    capacityPlan(network, buses.length, request.outages === "branches", processors()),
    buses.length,
    (from, to) => ({ op: "capacity", request: { ...request, buses: buses.slice(from, to) } }),
    (part) => {
      if (part.status !== "converged") throw new Error(`the network as it is has no solution (${part.status.replaceAll("_", " ")}): ${part.error?.message ?? "no details"}`);
      onPart(part);
    },
    signal,
  );
}

/** Solves `steps` steps of a load profile and reports each finished part, in any order; `SeriesParts` joins them. */
export async function solveSeries(request: SeriesRequest, steps: number, onPart: (part: SeriesResult) => void, signal?: AbortSignal): Promise<void> {
  await inChunks<SeriesResult>(
    plan(request.network.buses.length, steps, processors()),
    steps,
    (from, to) => ({ op: "series", request: { ...request, first_step: from + 1, steps: to - from } }),
    (part) => {
      if (part.status !== "completed") throw new Error(part.error?.message ?? part.status);
      onPart(part);
    },
    signal,
  );
}

/** The network with the set points of one step (from 1) of a profile. */
export async function networkAtStep(request: SeriesRequest, step: number): Promise<NetworkDoc> {
  const { result } = await call<{ ok: boolean; network?: NetworkDoc; error?: string }>({ op: "series-step", request: { ...request, first_step: step } });
  if (!result.network) throw new Error(result.error ?? "no network");
  return result.network;
}

/** Maximum loading and PV curve; browser only, like the other batch studies. */
export async function solveContinuation(request: ContinuationRequest): Promise<{ result: ContinuationResult; ms: number }> {
  return call<ContinuationResult>({ op: "continuation", request });
}

/** The network with the difference between generation and load shared over all generators, in proportion to the room they have. */
export async function balanceGeneration(network: NetworkDoc): Promise<NetworkDoc> {
  const { result } = await call<BalanceResult>({ op: "balance", request: { network, options: { max_iterations: 20 } } });
  if (!result.network) throw new Error(`generation cannot be balanced: ${result.error?.message ?? result.status}`);
  return result.network;
}

/** File types of `readNetworkFile`, for the `accept` attribute of a file input. */
export const NETWORK_FILES = ".m,.raw,.json,.cdf,.cf,.txt,.xlsx,.p,.pkl,.mat";

const AS_JSON = 'a pandapower net opens as JSON. Save it with pandapower.to_json(net, "net.json") and import that file.';
/** How to get a file that opens here, from one that does not. The file picker offers these too, so that people read it. */
const HOW: Record<string, string> = {
  xlsx: AS_JSON,
  p: AS_JSON,
  pkl: AS_JSON,
  mat: 'a .mat file does not open here, but the text file of the same case does. Make it in MATLAB or Octave with savecase("case.m", mpc) and import that file.',
};

/** Why a file with this name cannot be a network that opens here, and what to do; null if it can be one. */
export function wrongFile(name: string): string | null {
  return HOW[name.split(".").pop()!.toLowerCase()] ?? null;
}

/** Text of a file in UTF-8 (UTF-16 with a byte order mark, as Excel writes "Unicode text"), or in Latin-1 as many older MATPOWER and PSS/E files are. */
export async function readText(file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  const start = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (start[0] === 0xff && start[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("latin1").decode(bytes);
  }
}

/**
 * Reads a network the user picked: a MATPOWER `.m` case, a PSS/E `.raw` file, a net of
 * `pandapower.to_json`, a file in the IEEE Common Data Format or an `openflux.network` document. `notes` say what the file holds and the network does not;
 * they can change the results, so show them. `layout` has the coordinates of the file, if any.
 */
export async function readNetworkFile(file: File): Promise<{ network: NetworkDoc; notes: string[]; layout: Layout | null }> {
  const wrong = wrongFile(file.name);
  if (wrong) throw new Error(wrong);
  const text = await readText(file);
  const { result } = await call<{ ok: boolean; network?: NetworkDoc; notes?: string[]; places?: Places | null; error?: string }>({ op: "import", text, fileName: file.name });
  if (!result.ok || !result.network) throw new Error(result.error ?? "import failed");
  return { network: result.network, notes: result.notes ?? [], layout: result.places ? layoutOnMap(result.network, result.places) : null };
}

/**
 * The network as a MATPOWER case. Every line of `comment` stands at the top of the file,
 * for the source and licence of the data. `name` is the file name without `.m`; `notes` say
 * what the format could not hold, and stand in the file as well.
 */
export async function matpowerCase(network: NetworkDoc, comment: string): Promise<{ name: string; text: string; notes: string[] }> {
  const { result } = await call<{ ok: boolean; name?: string; text?: string; notes?: string[]; error?: string }>({ op: "matpower", network, comment });
  if (!result.ok || !result.name || !result.text) throw new Error(result.error ?? "export failed");
  return { name: result.name, text: result.text, notes: result.notes ?? [] };
}

/**
 * The network as a PSS/E RAW file of version 33. The first line of `comment` becomes its second
 * title line, up to 60 characters; there is no other place for a comment.
 */
export async function psseCase(network: NetworkDoc, comment: string): Promise<{ text: string; notes: string[] }> {
  const { result } = await call<{ ok: boolean; text?: string; notes?: string[]; error?: string }>({ op: "psse", network, comment });
  if (!result.ok || !result.text) throw new Error(result.error ?? "export failed");
  return { text: result.text, notes: result.notes ?? [] };
}

export async function engineVersion(): Promise<string> {
  return (await call<string>({ op: "version" })).result;
}

export function download(filename: string, data: unknown, type = "application/json") {
  const blob = data instanceof Blob ? data : new Blob([typeof data === "string" ? data : JSON.stringify(data, null, 1)], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
