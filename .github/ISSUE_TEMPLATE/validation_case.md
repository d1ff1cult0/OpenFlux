---
name: Validation case
about: Propose a network case for the validation corpus, or report a discrepancy
title: "Validation case: "
labels: validation
---

**Case**
Name, size (buses/branches), and where it comes from (URL, version or commit).

**Licence**
SPDX identifier and a link to the licence. Only redistributable data can be
added to the corpus.

**Why it is useful**
What it exercises (e.g. phase shifters, multiple islands, heavy loading,
ill-conditioning) and which corpus tier it belongs to (`core` or a future
`difficult` tier).

**Observed behaviour (if reporting a discrepancy)**
OpenFlux version/commit, command, and the relevant part of
`validation/reports/latest.json`, plus the reference solver and version.

Reference solutions are generated only by the pinned oracle in
`validation/oracle/`; please do not submit hand-made reference files.
