import Link from "next/link";
import { Fragment } from "react";
import { CopyCode } from "@/components/CopyCode";
import { PageHead } from "@/components/Shell";
import { pageMetadata, REPO_URL } from "@/site";
import reference from "./reference.json";

export const metadata = pageMetadata("/engineer/python");

/** Text, or code that may name something else on this page. See crates/openflux-python/reference.py. */
type Inline = string | { code: string; to?: string };
interface Block {
  kind: string;
  text?: string | Inline[];
  items?: Inline[][];
}
interface Entry {
  id: string;
  name: string;
  signature?: string;
  doc: Block[];
}
interface Module {
  id: string;
  doc: Block[];
  functions: Entry[];
  classes: (Entry & { members: Entry[] })[];
}

const MODULES = reference as Module[];
const TITLES: Record<string, string> = {
  openflux: "Load, solve and study networks",
  "openflux.pandapower": "pandapower nets",
  "openflux.pypsa": "PyPSA networks",
  "openflux.matrices": "Matrices and sensitivity factors",
};

function Text({ parts }: { parts: Inline[] }) {
  return parts.map((p, i) =>
    typeof p === "string" ? (
      <Fragment key={i}>{p}</Fragment>
    ) : p.to ? (
      <a key={i} href={`#${p.to}`}>
        <code>{p.code}</code>
      </a>
    ) : (
      <code key={i}>{p.code}</code>
    ),
  );
}

function Doc({ blocks, label }: { blocks: Block[]; label: string }) {
  return blocks.map((b, i) =>
    b.kind === "code" ? (
      <pre key={i} className="mono api-pre" tabIndex={0} role="region" aria-label={`Example: ${label}`}>
        {b.text as string}
      </pre>
    ) : b.kind === "list" ? (
      <ul key={i}>
        {b.items!.map((item, k) => (
          <li key={k}>
            <Text parts={item} />
          </li>
        ))}
      </ul>
    ) : (
      <p key={i}>
        <Text parts={b.text as Inline[]} />
      </p>
    ),
  );
}

export default function Page() {
  return (
    <>
      <PageHead title="Python reference" lead="Every function and class of the openflux package, with its parameters and results." />
      <div className="content reference with-reference-contents">
        <div className="prose">
          <p>
            Install it with the command below, and import it as <code>openflux</code>. The <Link href="/engineer/install">overview</Link> shows what it is for, and the{" "}
            <Link href="/learn/guides">guides</Link> have complete examples with their output.
          </p>
          <CopyCode label="installation">pip install openflux-engine --find-links https://github.com/d1ff1cult0/OpenFlux/releases/expanded_assets/v0.23.0</CopyCode>
        </div>
        <nav aria-label="Contents">
          {MODULES.map((m) => (
            <div key={m.id}>
              <a href={`#${m.id}`}>{TITLES[m.id]}</a>
              <p>
                {[...m.functions, ...m.classes].map((e) => (
                  <Fragment key={e.id}>
                    <a href={`#${e.id}`}>
                      <code>{e.name}</code>
                    </a>{" "}
                  </Fragment>
                ))}
              </p>
            </div>
          ))}
        </nav>
        <div className="prose">
          {MODULES.map((m) => (
            <section key={m.id} aria-labelledby={m.id}>
              <h2 id={m.id}>{TITLES[m.id]}</h2>
              <p className="module">
                <code>{m.id}</code>
              </p>
              <Doc blocks={m.doc} label={m.id} />
              {m.functions.map((f) => (
                <article key={f.id} aria-labelledby={f.id}>
                  <h3 id={f.id}>{f.name}</h3>
                  <pre className="mono api-pre" tabIndex={0} role="region" aria-label={`Signature of ${f.id}`}>
                    {f.signature}
                  </pre>
                  <Doc blocks={f.doc} label={f.name} />
                </article>
              ))}
              {m.classes.map((c) => (
                <article key={c.id} aria-labelledby={c.id}>
                  <h3 id={c.id}>
                    {c.name} <small>class</small>
                  </h3>
                  <Doc blocks={c.doc} label={c.name} />
                  {c.members.length > 0 && (
                    <dl>
                      {c.members.map((x) => (
                        <div key={x.id} id={x.id}>
                          <dt>
                            <code>{x.signature}</code>
                          </dt>
                          {x.doc.length > 0 && (
                            <dd>
                              <Doc blocks={x.doc} label={x.name} />
                            </dd>
                          )}
                        </div>
                      ))}
                    </dl>
                  )}
                </article>
              ))}
            </section>
          ))}
          <p>
            This page is made from the <a href={`${REPO_URL}/tree/main/crates/openflux-python/python/openflux`}>source of the package</a>. The documents behind the results, with
            their units, are in the <a href={`${REPO_URL}/blob/main/spec/formats.md`}>description of the formats</a>.
          </p>
        </div>
      </div>
    </>
  );
}
