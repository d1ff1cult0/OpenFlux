"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ImportNotes } from "@/components/ImportNotes";
import { download, matpowerCase, NETWORK_FILES, readNetworkFile } from "@/engine/client";
import { handOver } from "@/engine/handoff";
import type { NetworkDoc } from "@/engine/types";

interface Converted {
  file: string;
  network: NetworkDoc;
  notes: string[];
  matpower: { name: string; text: string; notes: string[] };
}

const COUNTS = [
  ["buses", "Buses"],
  ["branches", "Branches"],
  ["generators", "Generators"],
  ["loads", "Loads"],
  ["shunts", "Shunts"],
] as const;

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
      const { network, notes } = await readNetworkFile(file);
      const matpower = await matpowerCase(network, [`Converted from ${file.name}`, ...notes.map((n) => `Import: ${n}`)].join("\n"));
      setDone({ file: file.name, network, notes, matpower });
    } catch (e) {
      setError(`${file.name}: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const openInWorkbench = () => {
    if (!done) return;
    try {
      handOver(done.network, done.notes);
    } catch {
      setError("This network is too large to hand over; download it and use Import in the Grid workbench.");
      return;
    }
    router.push("/engineer/grid?from=handoff");
  };

  return (
    <div className="converter">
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
        <span>or drop a .raw, .m or .json file here</span>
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
          <div className="converter-actions">
            <button type="button" className="primary" onClick={() => download(`${done.matpower.name}.m`, done.matpower.text, "text/plain")}>
              Download MATPOWER case
            </button>
            <button type="button" onClick={() => download(`${done.network.name || "network"}.json`, done.network)}>
              Download JSON
            </button>
            <button type="button" onClick={openInWorkbench}>
              Solve it in the Grid workbench
            </button>
          </div>
        </>
      )}
    </div>
  );
}
