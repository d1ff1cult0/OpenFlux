# Governance

## Maintainer model

OpenFlux currently has a **single maintainer** (GitHub: `d1ff1cult0`), who
acts as final decision-maker (BDFL-style) until there are more maintainers.
The goal is to move to a small group of maintainers deciding by lazy
consensus, with the founding maintainer's tie-break removed once at least
three maintainers are active.

## Decisions

| Kind of decision | Process |
|---|---|
| Architecture (crate boundaries, formats, storage, licensing model) | A pull request adding an ADR to [ARCHITECTURE.md](ARCHITECTURE.md) (context, decision, consequences). Open for comment for at least 7 days unless urgent. Superseding an ADR requires a new ADR. |
| Format changes | Follow the versioning policy in [spec/formats.md](spec/formats.md). Breaking changes need an ADR or a CHANGELOG entry with migration notes. |
| Numerical behaviour, tolerances, references | Maintainer review required (CODEOWNERS). Tolerance changes need a written rationale; references are regenerated only by the pinned oracle. |
| Data sources and licences | A source is integrated only after its licence is recorded in `web/src/platform/registry.ts`; anything uncertain is treated as restricted. |
| Releases | Cut by a maintainer when `main` passes the definition of done in [AGENTS.md](AGENTS.md); the CHANGELOG is finalised in the release commit and tagged `vX.Y.Z`. |
| Security-sensitive changes | Handled privately through GitHub Security Advisories ([SECURITY.md](SECURITY.md)); fixes are reviewed by a maintainer before disclosure. |

CI fails pull requests that change protected validation files unless a
maintainer adds the `reference-update` label.

`.github/CODEOWNERS` currently names the maintainer's personal account for the
protected paths (validation references, corpus, oracle, LICENSE, NOTICE). It
should move to a GitHub organisation team once one exists.

## Becoming a maintainer

Contributors who have made sustained, high-quality contributions (code,
reviews, validation cases, documentation) over several months, and who follow
the guardrails in [AGENTS.md](AGENTS.md), can be invited by the existing
maintainers or may ask. New maintainers get write access and are added to
CODEOWNERS. Maintainers who are inactive for a year may be moved to emeritus
status.

## Maintenance policy

- **Dependencies.** Update regularly (at least before each release); security
  updates as soon as practical. Oracle dependencies stay pinned and are only
  upgraded together with a full reference regeneration and an explained diff
  of the validation report.
- **Provider API changes.** When an upstream data API changes or breaks, the
  affected connector fails visibly (error in the API response, notice in the
  UI) rather than serving partial or guessed data. Fixes record the date and
  the provider change in the CHANGELOG. If a provider's licence terms change,
  the registry is updated first and the data is withheld until it is.
- **Deprecation.** Features without a maintainer or users, or that cannot be
  validated, are marked deprecated in the CHANGELOG for at least one minor
  release before removal. Format versions are supported for reading for at
  least one minor release after a new version is introduced.
- **Release cadence.** The aim is a minor release roughly every two to three
  months while in 0.x, and patch releases as needed. This is an aim, not a
  promise.

## Code of conduct

All participation is governed by [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
