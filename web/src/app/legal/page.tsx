import type { Metadata } from "next";
import { connection } from "next/server";
import { PageHead } from "@/components/Shell";
import { operator } from "@/platform/operator";

export const metadata: Metadata = { title: "Legal notice" };

export default async function Page() {
  await connection();
  const op = operator();
  return (
    <>
      <PageHead title="Legal notice" />
      <div className="content prose">
        {op.name ? (
          <>
            <h2>Operator of this website</h2>
            <p>
              {op.name}
              {op.address && (
                <>
                  <br />
                  {op.address}
                </>
              )}
              {op.email && (
                <>
                  <br />
                  <a href={`mailto:${op.email}`}>{op.email}</a>
                </>
              )}
              {op.extra && (
                <>
                  <br />
                  {op.extra}
                </>
              )}
            </p>
          </>
        ) : (
          <div className="notice warn">
            <strong>No operator details configured.</strong> Whoever runs a public instance of OpenFlux must identify themselves here by setting{" "}
            <code>OPENFLUX_OPERATOR_NAME</code>, <code>OPENFLUX_OPERATOR_ADDRESS</code> and <code>OPENFLUX_OPERATOR_EMAIL</code>.
          </div>
        )}
        <h2>Software</h2>
        <p>
          OpenFlux is open-source software licensed under the Apache License 2.0. It is provided &ldquo;as is&rdquo;, without warranty of any kind.
          Results are for research and education; they are not a substitute for engineering studies by qualified professionals.
        </p>
        <h2>Data</h2>
        <p>
          Third-party data is shown under its own licence with attribution; see <a href="/trust/sources">Data sources &amp; licences</a>.
        </p>
      </div>
    </>
  );
}
