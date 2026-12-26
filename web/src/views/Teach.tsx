"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { tableCsv } from "@/components/chartTable";
import { CopyCode } from "@/components/CopyCode";
import { DataTable, fmt, type Column } from "@/components/DataTable";
import { hasLoadings, isRated, keyTable, makeVariants, MAX_STUDENTS, newSeed, questionText, studentTable, variantNetwork, workbenchPath, type Assignment, type Variant } from "@/engine/assignment";
import { balanceGeneration, download, readNetworkFile, solve } from "@/engine/client";
import { embedCode, embedPath, fragmentOf } from "@/engine/embed";
import { PLAY_BUSES } from "@/engine/placing";
import { unpackNetwork } from "@/engine/sharedNetwork";
import type { NetworkDoc } from "@/engine/types";

export interface TeachCase {
  id: string;
  title: string;
  /** The file has a solution only after its generation is balanced. */
  balance: boolean;
}

const EMBED_LOADS = [60, 70, 80, 90, 100, 110, 120, 130, 140, 150];

function CaseSelect({ id, cases, value, onChange }: { id: string; cases: TeachCase[]; value: string; onChange: (id: string) => void }) {
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      {cases.map((c) => (
        <option key={c.id} value={c.id}>
          {c.title}
        </option>
      ))}
    </select>
  );
}

/** The field for the link of a network of one's own, instead of one of the library. */
function LinkField({ id, value, onChange }: { id: string; value: string; onChange: (link: string) => void }) {
  return (
    <div className="tool-group">
      <label htmlFor={id}>or the link of your own network</label>
      <input id={id} type="text" value={value} onChange={(e) => onChange(e.target.value)} placeholder="Paste it here" autoComplete="off" spellCheck={false} />
    </div>
  );
}

function LinkWarning({ link }: { link: string }) {
  if (!link.trim() || fragmentOf(link)) return null;
  return (
    <p className="notice warn" role="status">
      There is no network of your own in this link. Build or import one in the workbench, press Copy link, and paste the whole link here.
    </p>
  );
}

/** The code of a live network for a course page, with the network as it will look. */
export function EmbedMaker({ cases, site }: { cases: TeachCase[]; site: string }) {
  const id = useId();
  const [caseId, setCaseId] = useState("pglib_case14_ieee");
  const [load, setLoad] = useState(100);
  const [link, setLink] = useState("");
  const fragment = fragmentOf(link) ?? undefined;
  const title = fragment ? "Power network" : cases.find((c) => c.id === caseId)!.title;
  const query = load === 100 ? "" : `load=${load / 100}`;
  const src = embedPath({ caseId, fragment, query });
  return (
    <div className="teach-tool">
      <div className="play-controls">
        <div className="tool-group">
          <label htmlFor={`${id}case`}>Network</label>
          <CaseSelect
            id={`${id}case`}
            cases={cases}
            value={caseId}
            onChange={(next) => {
              setCaseId(next);
              setLink("");
            }}
          />
        </div>
        <LinkField id={`${id}link`} value={link} onChange={setLink} />
        <div className="tool-group">
          <label htmlFor={`${id}load`}>Load at the start</label>
          <select id={`${id}load`} value={load} onChange={(e) => setLoad(Number(e.target.value))}>
            {EMBED_LOADS.map((p) => (
              <option key={p} value={p}>
                {p} %
              </option>
            ))}
          </select>
        </div>
      </div>
      <LinkWarning link={link} />
      <CopyCode label="the code for your course page">{embedCode({ site, caseId, fragment, title, query })}</CopyCode>
      {/* A new element for every address, as a frame that changes its address adds a step to the history. */}
      <iframe key={src} src={src} title={`${title}, interactive power flow`} loading="lazy" />
    </div>
  );
}

interface Made extends Assignment {
  /** Losses of the unchanged network, for the question that compares with them. */
  baseLosses: number | undefined;
}

const ends = (net: NetworkDoc, k: number) => `${net.branches[k - 1].from}–${net.branches[k - 1].to}`;

function columns(made: Made): Column<Variant>[] {
  const branch = (k: number | null) => (k ? `${k}: ${ends(made.net, k)}` : "");
  return [
    { key: "student", label: "Student", value: (v) => v.student, align: "r" },
    { key: "load", label: "Load %", value: (v) => v.load_percent, align: "r" },
    { key: "line", label: "Line out", value: (v) => v.line, format: (_, v) => branch(v.line) },
    {
      key: "link",
      label: "Case",
      value: (v) => v.student,
      format: (_, v) => (
        <a href={workbenchPath(made, v)} target="_blank" rel="noopener" aria-label={`Open the case of student ${v.student}`}>
          Open
        </a>
      ),
    },
    { key: "losses", label: "Losses MW", value: (v) => v.answers.losses_mw, align: "r", format: (x) => fmt(x, 1) },
    { key: "vmin", label: "Lowest V pu", value: (v) => v.answers.lowest_voltage_pu, align: "r", format: (x) => fmt(x, 3) },
    { key: "vbus", label: "at bus", value: (v) => v.answers.lowest_voltage_bus, align: "r" },
    ...(hasLoadings(made) ? loadingColumns(branch) : []),
  ];
}

function loadingColumns(branch: (k: number | null) => string): Column<Variant>[] {
  return [
    { key: "loading", label: "Highest loading %", value: (v) => v.answers.highest_loading_percent, align: "r", format: (x) => fmt(x, 1) },
    { key: "branch", label: "on branch", value: (v) => v.answers.highest_loading_branch, format: (_, v) => branch(v.answers.highest_loading_branch) },
    { key: "overloads", label: "Overloads", value: (v) => v.answers.overloads, align: "r" },
  ];
}

interface Chosen {
  net: NetworkDoc;
  title: string;
  balance: boolean;
  /** For the files and the seed. */
  name: string;
}

async function libraryNetwork({ id, title, balance }: TeachCase, signal: AbortSignal): Promise<Chosen> {
  const response = await fetch(`/cases/${id}.json`, { signal });
  if (!response.ok) throw new Error(`the network could not be loaded (HTTP ${response.status})`);
  const file = (await response.json()) as NetworkDoc;
  return { net: balance ? await balanceGeneration(file) : file, title, balance, name: id };
}

async function ownNetwork(fragment: string): Promise<Chosen> {
  const text = await unpackNetwork(fragment).catch(() => null);
  if (!text) throw new Error("the network in the link cannot be read; part of the link may be missing");
  const { network } = await readNetworkFile(new File([text], "network.json"));
  if (network.buses.length > PLAY_BUSES) throw new Error(`a network of your own can have up to ${PLAY_BUSES} buses here`);
  return { net: network, title: network.name || "network in the link", balance: false, name: "own-network" };
}

/** Makes a different case for every student and the answers, all in the browser. */
export function AssignmentMaker({ cases }: { cases: TeachCase[] }) {
  const id = useId();
  const [caseId, setCaseId] = useState(cases[0].id);
  const [link, setLink] = useState("");
  const [students, setStudents] = useState("30");
  const [seed, setSeed] = useState("");
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<Made | null>(null);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  /** What is on the page always belongs to the settings above it. */
  const change = (set: () => void) => {
    running.current?.abort();
    set();
    setProgress(null);
    setError(null);
    setMade(null);
  };

  const make = async (e: FormEvent) => {
    e.preventDefault();
    running.current?.abort();
    const { signal } = (running.current = new AbortController());
    const fragment = fragmentOf(link) ?? undefined;
    if (link.trim() && !fragment) return;
    const count = Number(students);
    const text = seed.trim() || newSeed();
    setSeed(text);
    setError(null);
    setMade(null);
    setProgress("Loading the network…");
    try {
      const { net, title, balance, name } = fragment ? await ownNetwork(fragment) : await libraryNetwork(cases.find((c) => c.id === caseId)!, signal);
      // The options of the workbench, so that the links lead to the same solution.
      const run = async (network: NetworkDoc) => (await solve({ network, method: "ac", options: { enforce_q_limits: false } })).result;
      const base = await run(variantNetwork(net, 100));
      if (base.status !== "converged") throw new Error("the power flow of this network has no solution yet. Open it in the workbench, for example to balance its generation, and copy the link again");
      const rated = isRated(net);
      const variants = await makeVariants({ caseId: name, net, rated, students: count, seed: text }, run, { signal, onProgress: (done) => setProgress(`Solved ${done} of ${count}`) });
      setMade({ caseId: name, fragment, title, balance, net, variants, site: window.location.origin, baseLosses: base.summary?.branch_losses_mw });
      setProgress(`${count} ${count === 1 ? "variant" : "variants"} ready`);
    } catch (err) {
      if (signal.aborted) return;
      setProgress(null);
      setError(`No assignment made: ${(err as Error).message}.`);
    }
  };

  return (
    <div className="teach-tool">
      <form className="play-controls" onSubmit={make}>
        <div className="tool-group">
          <label htmlFor={`${id}case`}>Network</label>
          <CaseSelect id={`${id}case`} cases={cases} value={caseId} onChange={(v) => change(() => (setCaseId(v), setLink("")))} />
        </div>
        <LinkField id={`${id}link`} value={link} onChange={(v) => change(() => setLink(v))} />
        <div className="tool-group">
          <label htmlFor={`${id}students`}>Students</label>
          <input id={`${id}students`} type="number" min={1} max={MAX_STUDENTS} step={1} required value={students} onChange={(e) => change(() => setStudents(e.target.value))} />
        </div>
        <div className="tool-group">
          <label htmlFor={`${id}seed`}>Seed text</label>
          <input id={`${id}seed`} type="text" maxLength={100} autoComplete="off" placeholder="made for you" value={seed} onChange={(e) => change(() => setSeed(e.target.value))} aria-describedby={`${id}seedhelp`} />
        </div>
        <button type="submit" className="primary">
          Make the assignment
        </button>
        <span role="status">{progress}</span>
      </form>
      <p id={`${id}seedhelp`} className="teach-note">
        The same network and seed text always give the same variants, and a larger group keeps those of a smaller one. Leave it empty for a new text. Note it down and keep it to
        yourself: whoever knows it can make the answer key here. Keep the files you download: a later version of the engine or of a network can change the variants.
      </p>
      <LinkWarning link={link} />
      {error && (
        <div className="notice bad" role="alert">
          {error}
        </div>
      )}
      {made && (
        <>
          <h3>Question</h3>
          <div className="teach-question">
            <CopyCode label="the question">{questionText(made)}</CopyCode>
          </div>
          <h3>Variants and answers for {made.variants.length === 1 ? "1 student" : `${made.variants.length} students`}</h3>
          <DataTable rows={made.variants} columns={columns(made)} rowKey={(v) => String(v.student)} caption={`Variants of the ${made.title} with their answers`} />
          <p className="teach-note">
            Branches are numbered as in the workbench, with the buses at their ends.
            {made.baseLosses !== undefined && ` The unchanged network loses ${fmt(made.baseLosses, 1)} MW.`} The answer key has more decimals.
          </p>
          <div className="converter-actions">
            <button type="button" onClick={() => download(`${made.caseId}-students.csv`, tableCsv(studentTable(made)), "text/csv")}>
              List for students (.csv)
            </button>
            <button type="button" onClick={() => download(`${made.caseId}-answer-key.csv`, tableCsv(keyTable(made)), "text/csv")}>
              Answer key (.csv)
            </button>
          </div>
        </>
      )}
    </div>
  );
}
