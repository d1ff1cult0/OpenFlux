## What and why

<!-- One logical change. Link the issue or backlog item id. -->

## Verification

<!-- Paste summaries, e.g. test counts and the validation score line. -->

- [ ] `cargo fmt --all --check`
- [ ] `cargo clippy --workspace --all-targets -- -D warnings`
- [ ] `cargo test --workspace`
- [ ] `cargo run --release -p openflux-validate -- --baseline validation/baseline.json` (no failures, no regressions)
- [ ] Web: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`

## Checklist

- [ ] Numerical behaviour changed? CHANGELOG entry with before/after validation numbers; spec updated.
- [ ] No hand edits to `validation/references/`; tolerance changes have a rationale and maintainer review.
- [ ] New data source? Licence verified and recorded in `web/src/platform/registry.ts`; restricted data withheld in public mode.
- [ ] No secrets, no `.env`, no generated files committed.
- [ ] Docs and `STATUS.md` updated where relevant; backlog item status updated.
