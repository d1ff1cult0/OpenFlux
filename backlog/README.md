# Backlog

`backlog.json` is the machine-readable backlog. Humans and coding agents use it
to choose the next task (see the "Continue this project" protocol in
[AGENTS.md](../AGENTS.md)). Milestones and their rationale are in
[ROADMAP.md](../ROADMAP.md); what happened is logged in [STATUS.md](../STATUS.md).

## Schema (`openflux.backlog/v0`)

```json
{
  "format": "openflux.backlog/v0",
  "updated": "YYYY-MM-DD",
  "items": [
    {
      "id": "q-limit-enforcement",
      "title": "Reactive-limit enforcement with PV-to-PQ switching",
      "area": "engine",
      "priority": 1,
      "status": "todo",
      "depends_on": ["ci-pipeline"],
      "acceptance": ["..."],
      "notes": "..."
    }
  ]
}
```

| Field | Type | Meaning |
|---|---|---|
| `format` | string | Always `openflux.backlog/v0`. |
| `updated` | string | Date of the last edit (ISO 8601). |
| `id` | string | Stable kebab-case identifier. Never reused or renamed; referenced by `depends_on` and STATUS.md. |
| `title` | string | One line. |
| `area` | string | `engine`, `validation`, `performance`, `platform`, `data`, `web`, `infra`, `docs`, `outreach`. |
| `priority` | integer | 1 (high), 2 (medium), 3 (low). |
| `status` | string | `todo`, `in-progress`, `done` or `blocked`. |
| `depends_on` | string[] | Ids that must be `done` before this item can start. |
| `acceptance` | string[] | Independently checkable criteria. All must hold for `done`. |
| `notes` | string | Context, pointers, and the reason when `blocked`. |

## Rules

- Picking work: highest priority `todo` item whose dependencies are all
  `done`; ties go to the earlier item in the file.
- Set `in-progress` when starting, `done` only after the definition of done in
  AGENTS.md passes, `blocked` with a reason when a human decision is needed.
- Add new items at the end; keep done items (they document what exists).
- Keep the file valid JSON. Check with
  `python3 -c "import json; json.load(open('backlog/backlog.json'))"`.
