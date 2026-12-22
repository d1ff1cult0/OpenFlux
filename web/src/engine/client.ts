"use client";

import type { ContinuationRequest, ContinuationResult, NetworkDoc, PowerFlowRequest, PowerFlowResult } from "./types";

/**
 * Browser client for the OpenFlux engine. Runs the Rust engine compiled to
 * WebAssembly in a Web Worker; falls back to the engine server (through the
 * /api/engine proxy) when WebAssembly is unavailable.
 */
type Pending = { resolve: (v: { result: unknown; ms: number }) => void; reject: (e: Error) => void };

let worker: Worker | null = null;
let workerFailed = false;
let seq = 0;
const pending = new Map<number, Pending>();

function getWorker(): Worker | null {
  if (workerFailed || typeof Worker === "undefined" || typeof WebAssembly === "undefined") return null;
  if (!worker) {
    try {
      worker = new Worker("/engine/worker.js", { type: "module" });
      worker.onmessage = (e: MessageEvent) => {
        const p = pending.get(e.data.id);
        if (!p) return;
        pending.delete(e.data.id);
        if (e.data.ok) p.resolve({ result: e.data.result, ms: e.data.ms });
        else p.reject(new Error(e.data.error));
      };
      worker.onerror = () => {
        workerFailed = true;
        for (const p of pending.values()) p.reject(new Error("engine worker failed to load"));
        pending.clear();
        worker = null;
      };
    } catch {
      workerFailed = true;
      return null;
    }
  }
  return worker;
}

function call<T>(msg: Record<string, unknown>): Promise<{ result: T; ms: number }> {
  const w = getWorker();
  if (!w) return Promise.reject(new Error("WebAssembly engine unavailable"));
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve: resolve as Pending["resolve"], reject });
    w.postMessage({ id, ...msg });
  });
}

export type EngineLocation = "browser" | "server";

export async function solve(request: PowerFlowRequest): Promise<{ result: PowerFlowResult; ms: number; where: EngineLocation }> {
  try {
    const r = await call<PowerFlowResult>({ op: "solve", request });
    return { ...r, where: "browser" };
  } catch (e) {
    if (!workerFailed) throw e;
    const t0 = performance.now();
    const res = await fetch("/api/engine/v0/powerflow", { method: "POST", body: JSON.stringify(request) });
    if (!res.ok && res.status !== 200) throw new Error(`engine server: HTTP ${res.status}`);
    return { result: (await res.json()) as PowerFlowResult, ms: performance.now() - t0, where: "server" };
  }
}

export async function solveMany(requests: PowerFlowRequest[]): Promise<{ result: PowerFlowResult[]; ms: number }> {
  return call<PowerFlowResult[]>({ op: "solveMany", requests });
}

/** Maximum loading and PV curve; browser only, like the other batch studies. */
export async function solveContinuation(request: ContinuationRequest): Promise<{ result: ContinuationResult; ms: number }> {
  return call<ContinuationResult>({ op: "continuation", request });
}

export async function importMatpower(text: string, name: string): Promise<NetworkDoc> {
  const { result } = await call<{ ok: boolean; network?: NetworkDoc; error?: string }>({ op: "importMatpower", text, name });
  if (!result.ok || !result.network) throw new Error(result.error ?? "import failed");
  return result.network;
}

export async function engineVersion(): Promise<string> {
  return (await call<string>({ op: "version" })).result;
}

export function download(filename: string, data: unknown, type = "application/json") {
  const blob = new Blob([typeof data === "string" ? data : JSON.stringify(data, null, 1)], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
