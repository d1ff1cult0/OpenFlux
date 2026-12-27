"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useKeptFocus } from "@/components/useKeptFocus";
import { ImportNotes } from "@/components/ImportNotes";
import { download, matpowerCase, NETWORK_FILES, psseCase, readNetworkFile } from "@/engine/client";
import { keep } from "@/engine/current";
import { packPlaces } from "@/engine/sharedNetwork";
import type { NetworkDoc } from "@/engine/types";

interface Converted {
  file: string;
  network: NetworkDoc;
  notes: string[];
  /** Where the buses are drawn, if the file has coordinates. */
  places?: string;
  matpower: { name: string; text: string; notes: string[] };
  /** The PSS/E file, or why there is none. */
  psse: { text: string; notes: string[] } | string;
}

const COUNTS = [
  ["buses", "Buses"],
  ["branches", "Branches"],
  ["generators", "Generators"],
  ["loads", "Loads"],
  ["shunts", "Shunts"],
] as const;

/** For who has no file at hand: networks of the library. */
const EXAMPLES = [
  { file: "pglib_case118_ieee.raw", label: "IEEE 118-bus system (.raw)" },
  { file: "pglib_case14_ieee.m", label: "IEEE 14-bus system (.m)" },
];

/** As much of a converted file as shows what is in it. */
const PREVIEW_LINES = 60;

export function ConverterView() {
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Converted | null>(null);

  const convert = async (file: File) => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const { network, notes, layout } = await readNetworkFile(file);
      const matpower = await matpowerCase(network, [`Converted from ${file.name}`, ...notes.map((n) => `Import: ${n}`)].join("\n"));
      const psse = await psseCase(network, `Converted from ${file.name}`).catch((e: Error) => e.message);
      const places = layout ? packPlaces(layout, network) : undefined;
      setDone({ file: file.name, network, notes, places, matpower, psse });
    } catch (e) {
      setError(`${file.name}: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const tryExample = async (name: string) => {
    setBusy(true);
    try {
      const r = await fetch(`/cases/${name}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      await convert(new File([await r.text()], name));
    } catch (e) {
      setDone(null);
      setError(`${name}: ${(e as Error).message}`);
      setBusy(false);
    }
  };

  // What the file is not yet comes first.
  const toMatpower = done !== null && !/\.(m|json)$/i.test(done.file);
  const result = done && (toMatpower || typeof done.psse === "string" ? done.matpower.text : done.psse.text);
  const lines = result?.split("\n") ?? [];
  const downloadPsse = () => {
    if (done && typeof done.psse !== "string") download(`${done.matpower.name}.raw`, done.psse.text, "text/plain");
  };

  const openInWorkbench = () => {
    if (!done) return;
    try {
      router.push(`/engineer/grid?from=${keep({ network: done.network, notes: done.notes, places: done.places })}`);
    } catch {
      setError("This network is too large to hand over; download it and use Import in the Grid workbench.");
    }
  };

  // The buttons rest while a file is converted.
  const focus = useKeptFocus();

  return (
    <div className="converter" {...focus}>
      <div
        className="drop-zone"
        data-over={over || undefined}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const f = e.dataTransfer.files[0];
          if (f && !busy) void convert(f);
        }}
      >
        <button type="button" className="primary" disabled={busy} onClick={() => input.current?.click()}>
          Choose a file
        </button>
        <span>or drop a .raw, .m, .json or IEEE CDF file here</span>
        <input
          ref={input}
          type="file"
          accept={NETWORK_FILES}
          hidden
          aria-label="Network file to convert"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void convert(f);
            e.target.value = "";
          }}
        />
      </div>
      <p className="converter-examples">
        No file at hand? Try{" "}
        {EXAMPLES.map((x, i) => (
          <span key={x.file}>
            {i > 0 && " or "}
            <button type="button" className="linklike" disabled={busy} onClick={() => void tryExample(x.file)}>
              {x.label}
            </button>
          </span>
        ))}
        .
      </p>
      <div role="status">
        {busy && <p>Converting…</p>}
        {done && (
          <p>
            <b>{done.file}</b> is converted.
          </p>
        )}
      </div>
      {error && (
        <div className="notice bad" role="alert">
          {error}
        </div>
      )}
      {done && (
        <>
          <dl className="converter-counts">
            {COUNTS.map(([key, label]) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>{(done.network[key] ?? []).length.toLocaleString("en-GB")}</dd>
              </div>
            ))}
          </dl>
          <ImportNotes notes={done.notes} />
          {done.matpower.notes.length > 0 && (
            <div className="notice" style={{ marginTop: 6 }}>
              In the MATPOWER case: {done.matpower.notes.join("; ")}.
            </div>
          )}
          {(typeof done.psse === "string" || done.psse.notes.length > 0) && (
            <div className="notice" style={{ marginTop: 6 }}>
              {typeof done.psse === "string" ? `No PSS/E file: ${done.psse}.` : `In the PSS/E file: ${done.psse.notes.join("; ")}.`}
            </div>
          )}
          <div className="converter-actions">
            <button type="button" className={toMatpower ? "primary" : undefined} onClick={() => download(`${done.matpower.name}.m`, done.matpower.text, "text/plain")}>
              Download MATPOWER case
            </button>
            <button type="button" className={toMatpower ? undefined : "primary"} disabled={typeof done.psse === "string"} onClick={downloadPsse}>
              Download PSS/E file
            </button>
            <button type="button" onClick={() => download(`${done.network.name || "network"}.json`, done.network)}>
              Download JSON
            </button>
            <button type="button" onClick={openInWorkbench}>
              Solve it in the Grid workbench
            </button>
          </div>
          <details className="converter-preview">
            <summary>Look at the {toMatpower || typeof done.psse === "string" ? "MATPOWER case" : "PSS/E file"}</summary>
            <pre tabIndex={0}>{lines.slice(0, PREVIEW_LINES).join("\n")}</pre>
            {lines.length > PREVIEW_LINES && <p>The first {PREVIEW_LINES} of {lines.length.toLocaleString("en-GB")} lines.</p>}
          </details>
        </>
      )}
    </div>
  );
}
