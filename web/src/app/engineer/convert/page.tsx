import Link from "next/link";
import { CopyCode } from "@/components/CopyCode";
import { PageData } from "@/components/PageData";
import { PageHead } from "@/components/Shell";
import { pageMetadata, REPO_URL } from "@/site";
import { ConverterView } from "@/views/Converter";

/** What people search for; the navigation has the short label. */
export const metadata = pageMetadata("/engineer/convert");

const FORMATS = [
  { name: "PSS/E RAW (.raw)", reads: "Versions 29 to 35", writes: "Version 33" },
  { name: "MATPOWER case (.m)", reads: "Version 2", writes: "Version 2" },
  { name: "pandapower net (.json)", reads: "Files of to_json, pandapower 2 and 3", writes: "No" },
  { name: "IEEE Common Data Format (.txt, .cdf)", reads: "Yes", writes: "No" },
  { name: "OpenFlux network (.json)", reads: "Yes", writes: "Yes" },
];

export default function Page() {
  return (
    <>
      <PageData href="/engineer/convert" />
      <PageHead
        title="Convert network files"
        lead="Turn PSS/E RAW files, pandapower nets and IEEE Common Data Format files into MATPOWER cases, and any of them into a PSS/E RAW file. The conversion runs in your browser: the file is not uploaded."
      />
      <div className="content converter-tool">
        <ConverterView />
      </div>
      <div className="content prose converter-about">
        <h2 id="formats">What it reads and writes</h2>
        <div className="converter-formats" role="region" aria-label="File formats" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th scope="col">Format</th>
                <th scope="col">Reads</th>
                <th scope="col">Writes</th>
              </tr>
            </thead>
            <tbody>
              {FORMATS.map((f) => (
                <tr key={f.name}>
                  <th scope="row">{f.name}</th>
                  <td>{f.reads}</td>
                  <td>{f.writes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          Whatever is approximated or left out in your file is listed after the conversion and in the comment at the top of the MATPOWER case. Costs and angle limits
          are not in the network model, so the case is meant for power flow and not for optimal power flow.
        </p>
        <h2 id="details">How each format is translated</h2>

        <details id="converted">
          <summary>From PSS/E</summary>
          <p>
            PSS/E power-flow raw data of versions 29 to 35: buses, loads, fixed and switched shunts, generators, branches, and transformers with two or three windings.
            The result is a balanced single-phase network in per unit.
          </p>
          <ul>
            <li>A transformer with three windings becomes an added star bus and three branches.</li>
            <li>Line shunts and magnetizing admittances become bus shunts. Loads of constant current stay so, except in a MATPOWER file, which has constant power only.</li>
            <li>A two-terminal DC line becomes a fixed load at both ends, at its scheduled power.</li>
            <li>VSC and multi-terminal DC lines, FACTS devices and induction machines are left out.</li>
            <li>Ratings A, B and C are kept, and so are areas, zones and the identifiers of loads, machines and circuits. Owners and machine data are not.</li>
          </ul>
        </details>

        <details id="to-psse">
          <summary>From MATPOWER to PSS/E</summary>
          <p>
            MATPOWER <code>.m</code> and OpenFlux <code>.json</code> files become a RAW file of version 33, the version that most other programs read as well. Buses, loads, shunts, generators, lines and two-winding transformers with their ratio and angle keep their values. Four things are written in another way:
          </p>
          <ul>
            <li>MATPOWER transformers can have line charging, and those of PSS/E cannot: it becomes a shunt at each end.</li>
            <li>A generator at a bus that does not hold its voltage becomes a negative load, because PSS/E takes a load bus to have no generation.</li>
            <li>Buses with a number above 999,997 get another one, and names are cut at 12 characters.</li>
            <li>A MATPOWER case has no frequency or machine data. The file says 60 Hz and a source reactance of 1 pu, which a power flow does not use. Change them for anything else.</li>
          </ul>
          <p>
            PSS/E can apply the reactive limits of generators and MATPOWER does not by default. If the voltages differ, look at that setting first.
          </p>
        </details>

        <details id="from-pandapower">
          <summary>From pandapower</summary>
          <p>
            Save the net with <code>{`pandapower.to_json(net, "net.json")`}</code> and choose that file. Files of pandapower 2 and 3 are read. The voltages are those of{" "}
            <code>pandapower.runpp</code> with its default options, or with the options stored in the net:
          </p>
          <ul>
            <li>Buses joined by a closed switch become one, with the lowest of their numbers. A line with one open end keeps its charging, at an added bus.</li>
            <li>Transformers get their tap position, and iron losses become shunts. Three windings become an added star bus and three branches.</li>
            <li>Storage, motors, wards and loads per phase become loads. DC lines become a generator at each end.</li>
            <li>Coordinates are not in the converted files, but the Grid workbench draws the network with them.</li>
            <li>Controllers are not run: taps and set points are as in the file.</li>
            <li>FACTS devices, converters and transformers with a tap table are not supported. The page then says which elements to take out of service first.</li>
          </ul>
        </details>

        <details id="from-cdf">
          <summary>From the IEEE Common Data Format</summary>
          <p>
            The test cases of the University of Washington, such as <code>ieee14cdf.txt</code> and <code>ieee300cdf.txt</code>, are in this format of 1973. Choose the file as it is. The format has the final voltages
            of its case, and generators hold their desired voltage. Transformers that change their tap keep the final ratio. A{" "}
            <Link href="/learn/guides/ieee-common-data-format">guide with all five cases</Link> compares them with the solutions in the files.
          </p>
        </details>

        <h2 id="checked">How it is checked</h2>
        <p>
          The 59 networks of pandapower 3.5.6 that <code>runpp</code> solves, of up to 9,241 buses, give the same voltages from their JSON file within 1e-9 per unit.
          So do several hundred random variants of two of them, with other taps, switches and elements. The example files of versions 2.0 to 2.13 agree within 2e-8.
        </p>
        <p>
          RAW and MATPOWER files of the same networks, published with PowerModels.jl, give the same voltages within 1e-6 per unit. Written cases were read by a separate
          MATPOWER reader and solved with PYPOWER, with the same voltages as OpenFlux. In the other direction, VeraGrid and ANDES read the RAW files of 27 networks with up to
          2,853 buses, made from MATPOWER cases, and find the same voltages wherever they make the same assumptions about loads, limits and the base power. PSS/E itself was not available for a
          comparison, so compare the voltages with your own solved case. How each field is translated is in the{" "}
          <a href={`${REPO_URL}/blob/main/spec/formats.md#psse-raw-import`}>format description</a>.
        </p>

        <p>
          More detail with an example: <Link href="/learn/guides/psse-raw">opening a RAW file without PSS/E</Link>,{" "}
          <Link href="/learn/guides/matpower-to-psse">converting a MATPOWER case to PSS/E</Link>,{" "}
          <Link href="/learn/guides/pandapower-to-psse">converting a pandapower net</Link>,{" "}
          <Link href="/learn/guides/psse-raw-to-pandapower">from RAW to pandapower</Link> and{" "}
          <Link href="/learn/guides/matpower-without-matlab">running a MATPOWER case without MATLAB</Link>.
        </p>

        <h2 id="many">Many files</h2>
        <p>
          The <Link href="/engineer/install">OpenFlux command and Python package</Link> do the same without a browser:
        </p>
        <CopyCode label="convert with the command">{`openflux convert grid.raw -o grid.m
openflux convert grid.m -o grid.raw
openflux convert net.json -o net.raw`}</CopyCode>
        <CopyCode label="convert with Python">{`import openflux

openflux.load("grid.raw").save("grid.m")
openflux.load("grid.m").save("grid.raw")`}</CopyCode>
        <p>PSS/E is a product of Siemens, and MATPOWER and pandapower are projects of their own; none of them has a part in OpenFlux.</p>
      </div>
    </>
  );
}
