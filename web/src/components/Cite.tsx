import { CopyCode } from "@/components/CopyCode";
import { REPO_URL } from "@/site";

const BIBTEX = `@software{openflux,
  title  = {OpenFlux: open-source power-system analysis},
  author = {{The OpenFlux contributors}},
  year   = {2026},
  url    = {${REPO_URL}},
  note   = {Apache-2.0. Version 0.16.0}
}`;

/** The BibTeX entry of the present version. */
export const Cite = () => <CopyCode label="the BibTeX entry">{BIBTEX}</CopyCode>;
