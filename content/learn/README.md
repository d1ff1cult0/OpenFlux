# Writing a course for OpenFlux Learn

Courses in this folder are public and licensed under CC BY 4.0 (see
[LICENSE.md](LICENSE.md)). The content model is `openflux.course/v0`
(ADR-009 in [ARCHITECTURE.md](../../ARCHITECTURE.md)); the web application
reads it from here at run time (`OPENFLUX_CONTENT_DIR` in the Docker image).

## Layout

```
content/learn/
  subjects.json                 subjects shown on /learn, in order
  <course-id>/
    course.json                 metadata, licence, chapter list
    chapters/<chapter-id>.md    one Markdown file per chapter
    figures/                    SVG, PNG, JPEG or WebP, referenced by file name
```

`course.json` gives `id` (equal to the folder name), `title`, `subject`,
`summary`, `level`, `authors`, `licence`, `visibility` (`public` here), `order`
(optional; lower comes first on the Learn page),
`related` (links to tools), `updated` and `chapters`, each with `id`,
`number`, `title` and `summary`. With `"notebook": "examples/guides/<id>.ipynb"` a chapter also becomes
a Jupyter notebook, opened with a button on its page: run `python content/learn/notebooks.py` after every
change to it. `python content/learn/run_notebooks.py <id>` runs one as a reader does, from an empty
environment and with real downloads. With `"part": "Outages and limits"` on consecutive chapters, lists show that heading above them. Copy
[power-flow-fundamentals/course.json](power-flow-fundamentals/course.json) as
a starting point.

## Chapter syntax

Markdown with GitHub tables and task lists, `$...$` and `$$...$$` maths
(KaTeX), and directives. Raw HTML is rejected.

| Directive | Use |
|---|---|
| `:::note[Title]`, also `keyidea`, `warning`, `examfocus`, `numbers`, `jfyi`, `lecture`, `pending` | Callout box |
| `:::example[Title]` with a nested `:::solution` | Worked example; the solution is folded |
| `:::quiz` with a task list (`- [x] right`, `- [ ] wrong`) | Multiple-choice self-test |
| `:::quiz` with a nested `:::answer` | Open self-test question; add `{exam}` for a past exam question |
| `::interactive[Caption]{component="per-unit" ...}` | Interactive figure: `per-unit`, `three-phase`, `power-flow`, `pv-curve`, `newton-map` or `shared-connection`, parameters as attributes |
| `::tool[Label]{href="/engineer/grid?case=..."}` | Link to a tool, shown as a button |
| `:sub[...]`, `:sup[...]` | Subscript and superscript in text |

A container that holds another container needs more colons than the one
inside it:

```
::::example[A 150 kV line on a 100 MVA base]
The line has $Z = 9 + j45\ \Omega$.

:::solution
$Z_\text{base} = 150^2/100 = 225\ \Omega$, so $z = 0.04 + j0.2$ pu.
:::
::::
```

Every figure needs alt text, and its title becomes the caption:
`![What the figure shows](pi-model.svg "Caption")`.

## Checks

`npm test` in `web/` parses every chapter (`src/learn/content.test.ts`): it
fails on unknown directives, unbalanced fences, maths KaTeX cannot typeset,
missing figures, unknown interactive components or cases, broken internal
links, quizzes without a correct choice or answer, and the em dash.

## Private courses

Courses that may not be published (for example study notes derived from
university lecture material) never go in this folder. They are converted
with `web/scripts/import-latex-course.mjs` into a directory outside the
repository and are served only where `OPENFLUX_LEARN_PRIVATE_DIR` names that
directory; see [web/README.md](../../web/README.md).
