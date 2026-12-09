# CLAUDE.md

Read [AGENTS.md](AGENTS.md); it is canonical. To continue the project, follow its
"Continue this project" protocol (STATUS.md → backlog/backlog.json → implement →
definition of done → update backlog and STATUS.md log → small commits).

Key guardrails:
- Never edit `validation/references/*` or tolerances to make tests pass.
- Never commit secrets; `.env` lives only at the repo root; never print its contents.
- Never bypass licence enforcement or fabricate data; label synthetic data.
- No `Co-Authored-By` or AI attribution lines in commits, tags or PRs.
- Web code: read `web/AGENTS.md` (Next.js 16 docs in `web/node_modules/next/dist/docs/`).
