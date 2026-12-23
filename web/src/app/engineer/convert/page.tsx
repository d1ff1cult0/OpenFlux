import Link from "next/link";
import { CopyCode } from "@/components/CopyCode";
import { PageHead } from "@/components/Shell";
import { pageMetadata, REPO_URL } from "@/site";
import { ConverterView } from "@/views/Converter";

/** What people search for; the navigation has the short label. */
export const metadata = pageMetadata("/engineer/convert");

export default function Page() {
  return (
    <>
      <PageHead
        title="Convert network files"
        lead="Turn a PSS/E RAW file into a MATPOWER case. The conversion runs in your browser: the file is not uploaded."
      />
      <div className="content prose">
        <ConverterView />

        <h2 id="converted">What is converted</h2>
        <p>
          PSS/E power-flow raw data of versions 32 to 35: buses, loads, fixed and switched shunts, generators, branches, and transformers with two or three windings.
          The result is a balanced single-phase network in per unit.
        </p>
        <ul>
          <li>A transformer with three windings becomes an added star bus and three branches.</li>
          <li>Line shunts and magnetizing admittances become bus shunts. Loads of constant current stay so, except in a MATPOWER file, which has constant power only.</li>
          <li>A two-terminal DC line becomes a fixed load at both ends, at its scheduled power.</li>
          <li>VSC and multi-terminal DC lines, FACTS devices and induction machines are left out.</li>
          <li>Only the first rating of a branch, A, is kept.</li>
        </ul>
        <p>
          Whatever is approximated or left out in your file is listed after the conversion and in the comment at the top of the MATPOWER case. Costs and angle limits
          are not in the network model, so the case is meant for power flow and not for optimal power flow. MATPOWER <code>.m</code> and OpenFlux <code>.json</code> files
          can be opened here too.
        </p>

        <h2 id="checked">How it is checked</h2>
        <p>
          RAW and MATPOWER files of the same networks, published with PowerModels.jl, give the same voltages within 1e-6 per unit. Written cases were read by a separate
          MATPOWER reader and solved with PYPOWER, with the same voltages as OpenFlux. PSS/E itself was not available for a comparison, so compare the voltages with
          your own solved case. How each field is translated is in the{" "}
          <a href={`${REPO_URL}/blob/main/spec/formats.md#psse-raw-import`}>format description</a>.
        </p>

        <p>
          More detail with an example: <Link href="/learn/guides/psse-raw">opening a RAW file without PSS/E</Link> and{" "}
          <Link href="/learn/guides/matpower-without-matlab">running a MATPOWER case without MATLAB</Link>.
        </p>

        <h2 id="many">Many files</h2>
        <p>
          The <Link href="/engineer/install">OpenFlux command and Python package</Link> do the same without a browser:
        </p>
        <CopyCode label="convert with the command">openflux convert grid.raw -o grid.m</CopyCode>
        <CopyCode label="convert with Python">{`import openflux

openflux.load("grid.raw").save("grid.m")`}</CopyCode>
        <p>PSS/E is a product of Siemens and MATPOWER a project of its own; neither has a part in OpenFlux.</p>
      </div>
    </>
  );
}
