---
name: sto-report-generator
description: 'Use this skill when writing, reviewing, or building academic reports with STO Report Generator: checking bibliography sources and citations, updating modular Markdown, fixing СТО/ГОСТ formatting, synchronizing figures, validating DOCX/PDF output, or adapting the generator.'
---

# STO Report Generator

<!-- cspell:words inonline websiteresponsibility Crossref DataCite Pandoc bibkey nominalizations -->

## Purpose

Use this repository-specific workflow for reports, course papers, NIR texts, DOCX output, and PDF previews assembled by
this generator repository.

This is not the `vkr-author` workflow. `vkr-author` was used as a source of useful checks, but this repository has its
own TypeScript generator, Python post-build step, Word COM PDF export, FSD-like architecture, Steiger architecture
checks, and STO validator.

## Repository Map

Read `references/repository-map.md` when changing code, adding a new report, or debugging a build.

Core paths:

- `src/index.ts` - CLI entrypoint: `new`, `check`, `build`, `generate`, and `validate-docx` commands.
- `src/app/builder.ts` - report assembly: sorted `.md` files, metadata, title page, DOCX packer.
- `src/app/report-scaffold.ts` - portable report folder scaffolding with `nir`, `coursework`, and `lab` profiles,
  templates, `report.config.json`, local `.gitignore`, and optional nested `git init`.
- `src/app/report-workflow.ts` - high-level `generate` orchestration from source preflight through DOCX validation.
- `src/features/markdown-parser/` - Markdown, citations, formulas, tables, images, STO flags.
- `src/shared/lib/report-config.ts` - resolved report profiles/config; keep report-specific overrides portable and relative.
- `src/shared/config/sto-rules.json` - portable STO constants used by formatting, parser guards, preflight checks and
  DOCX validation.
- `docs/sto-rules-coverage.md` - audit of STO rules already transferred from extracted standards and rules still worth automating.
- `docs/architecture/dotm-template-style-audit.md` - extracted DOTM style parameters that are safe to mirror in generated DOCX.
- `src/shared/config/sto-styles.ts` - DOCX styles and numbering derived from shared STO constants where practical.
- `scripts/post_build.py` - compatibility entrypoint for Word post-build.
- `scripts/sto_post_build/` - Python post-build package: formula repair, DOCX XML normalization, Word COM automation, dirty field cleanup, and PDF export.
- `src/shared/lib/sto-validator.ts` - XML-level STO checks after unpacking the `.docx`.
- `tests/source-preflight/regression_checks.ts` - source Markdown preflight checks before final build.
- `steiger.config.ts` - Feature-Sliced Design architecture checks.
- `.pre-commit-config.yaml` - pre-commit/pre-push quality gates.
- `reports/<report_name>/` - local report modules and images. Treat these as user/private working material.

## Standard Workflow

- Install dependencies when preparing a fresh checkout:

```powershell
npm install
uv sync
npm run hooks:install
```

- For a new report, scaffold the folder instead of copying an old report by hand:

```powershell
npm run new:report -- <report_name> --profile coursework --dir reports/<report_name> --title "<topic>"
```

Use `--profile nir`, `--profile coursework`, or `--profile lab`. `lab` intentionally omits referat/sources until
citations require them. `--type` changes title-page text only; it is not a profile selector.

- Inspect the target report directory and edit the smallest relevant `.md` modules. Do not rewrite a whole report in one
  file.
- When writing with sources, adding citations, reviewing a bibliography, or investigating an external checker's
  findings, follow [the bibliography workflow](../../../docs/bibliography-workflow.md) before accepting metadata or
  changing the publication type. A build-only request does not authorize rewriting the report or its bibliography.
- For drafting or improving connected Russian prose in any educational report profile (lab, coursework, NIR,
  or another supported profile), first follow
  [the report prose workflow](references/scientific-prose.md). Use its ordinary authoring pass for short edits;
  prepare variants only when needed. Keep trial drafts outside the report input directory. For a requested detector
  comparison, consult the [shared study results and contribution guide](../../../docs/case-studies/README.md) to choose
  a comparable control and record improvements, regressions, and unchanged outcomes. If only free overall scores
  are available, use the bounded localization procedure in the prose workflow to prioritize reading; it does not recover
  exact highlighted passages or replace a final full-document check. If a detailed heatmap from a previous revision is
  available, the same reference describes local reading-priority experiments and controls without old colors;
  an added benefit from the color information has not been established. When a full report JSON bundle (`text.json` +
  `ai_plain_layout.json`) is available, extract `level = 3` (`high`) character spans directly (`high_chars / textCharsCount`)
  without PDF or OCR, and do not rely on the report chat assistant's post-hoc stylistic explanations (`get_ai` returns
  only snippets and levels without detector reasons). When an authorized corporate/institutional 4-level cabinet is
  available, use its full map (red `L3`, orange `L2`, yellow `L1`, clean `L0`) even at `0%` red to inspect and reduce
  remaining orange/yellow spans; empirical runs (19 consecutive checks spaced 2–6 minutes apart) showed flat latencies
  (64–99 s) and zero throttling, though working from one map per pass (or combining an initial corporate map with
  free-pool `domate localize` probes between major passes before corporate confirmation, as in the
  [humanities 4-level study](../../../docs/case-studies/russian-report-humanities-4level.md)) remains good practice.
  For socio-humanitarian reports (history, law, political science), break canonical textbook chronology via
  problem-historiographical and legal-textual structure rather than synonym paraphrase, avoid rewriting already-clean
  `L0` sections, and select `"stylePreset": "sto-strict"` in `report.config.json` when strict non-bold STO typography
  is required. Note that an un-updated
  `portable` TOC adds ~4 percentage points of false red that disappears after real Word COM acceptance.
- Before source preflight, apply the bundled [`humanizer-ru`](../humanizer-ru/SKILL.md) skill to connected Russian prose
  that you draft or are asked to edit. Read its academic-genre exceptions and rewrite guide, remove actual chatbot
  artifacts and formulaic wording, then inspect the source diff. For a review-only request, report findings without
  rewriting. Do not infer AI authorship from soft style signals. Preserve scientific terminology, factual claims,
  numbers, citations, formulas, STO macros, YAML, and BibTeX. This required agent editorial step does not run inside
  `check`, `generate`, or CI. See `docs/report-authoring.md` for the author-facing procedure.
- If figures come from a notebook, refresh or sync figures before building the DOCX. For report-specific figure scripts,
  install optional dependencies with `uv sync --group figures` if needed.
- Run source preflight (review any `HINT: table-merge-candidate` lines when tables repeat left-column grouping keys;
  use `<!-- merge: cols=1,2 -->` and/or `<<` / `^^` per GOST 7.32-2017 when vertical/horizontal cell merging improves
  readability, or `<!-- merge: off -->` to keep a flat table explicitly; if `table-header-word-overflow` or
  `table-header-formula-wrap` warns that a wide table header does not fit at 14 pt, adjust `<!-- widths: ... -->`
  or reduce header/table font size with `<!-- font-size: header=12 -->` / `<!-- font-size: 12 -->`, 10–14 pt;
  `accept-word` also runs rendered PDF table checks for border clipping and mid-word breaks):

```powershell
npm run check:source -- reports/<report_name>
```

- Prefer the high-level generator for normal builds. It reads `report.config.json`; keep that file portable and
  relative, with no personal absolute paths. `check` and `generate` both use the same resolved profile/config:

```powershell
npm run generate:report -- reports/<report_name> --renderer word --validate
```

- Word generation works on Windows and WSL with Windows Word, Node.js, `uv.exe` and PowerShell.
  It runs source-driven formula/layout repair and final Word acceptance in one bounded workflow,
  then publishes the configured DOCX, optional sibling PDF, and `<basename>.acceptance.json`.
  With `postBuild.exportPdf: false`, an existing sibling PDF is untouched. Never submit a raw
  DOCX from a failed Word build. `portable` remains the scaffold default.
- For a large Word report, set `--word-timeout-seconds 1200` on `generate` or `audit`
  (integer 30–3600; full-render default 600 seconds). A full-render deadline failure cleans up
  owned processes and stops instead of repeating the same source pipeline interactively.
- Use lower-level commands only when debugging a specific step. The Python command below requires
  **native Windows Python**; on WSL use normal `generate --renderer word` instead:

```powershell
npx tsx src/index.ts build reports/<report_name> reports/<report_name>/build/<output>.docx
uv run python scripts/post_build.py reports/<report_name>/build/<output>.docx reports/<report_name>
npm run validate:docx -- reports/<report_name>/build/<output>.docx .agent-work/<report_name>_unpacked
```

- For code changes, run the non-Word quality gate:

```powershell
npm run quality
```

- For `reports/coursework_sad`, verify notebook figures if they were touched:

```powershell
uv run python reports/coursework_sad/scripts/verify_docx_figures.py reports/coursework_sad/coursework_sad.docx
```

## Bibliography during writing and review

Identify the source actually used: printed edition, published article, conference paper, repository preprint,
dataset version, or website page. Open the publisher/repository record and available source PDF; inspect its title
page, author list, publication details and pagination. Keep private PDFs, acquisition URLs, hashes and page-level
notes with the report, outside public Git. A PDF download alone does not establish which version it contains.

Use `@inonline` with `website` and verified `websiteresponsibility` for a preprint described as part of a repository
website; use `@techreport` for an actual report/series, or `@article` for the published journal version actually used.
Do not choose a type just to satisfy a parser. Article pages may be replaced by a verified article number;
publication place is not the conference venue. Print-only descriptions do not require an invented URL or access date.

An arXiv DOI identifies the work and resolves to its latest version; preserve the used revision in a versioned URL
and `version`. Distinguish it from the publisher DOI. Crossref/DataCite matches are metadata candidates, and a missing
match is not proof that a source is fictitious. For external findings, first compare recognized entries and numbering
with the final list, then assess each matched publication. The workflow documents the optional offline `--extracted`
comparison; it does not contact or validate the external service.

For a published dataset, the optional `--lookup-dataset <bibkey>` queries DataCite for that one record. Compare the candidate version and creators with the release page before recording a DOI. The regular audit works offline.

Record field-level results in `bibliography-evidence.json`, including unresolved fields. After actual verification,
enable `bibliographyEvidence: required` when bringing an existing report into this workflow. Run
`npm run audit:bibliography -- <report-dir> --require-evidence`, source preflight and DOCX validation. Inspect the
final bibliography and citations after Word acceptance. Hash/status checks do not replace source inspection.

## Supported STO Markdown Elements

These are generator-specific Markdown macros, not general Markdown or full LaTeX. Unknown environments must fail fast.

- `\sto_structural_heading{СОДЕРЖАНИЕ}` - structural unnumbered heading, with TOC generation for `СОДЕРЖАНИЕ`.
- `\begin{sto_bibliography}...\end{sto_bibliography}` - generated bibliography from cited BibTeX keys. Keep the block empty in `91_sources.md`; the parser fills it with used sources only.
- `\begin{sto_list}...\end{sto_list}` - STO bullet list; use raw Markdown bullets only inside this block.
- `\begin{sto_enum}...\end{sto_enum}` - STO ordered list; use raw Markdown numbering only inside this block.

The allowed environments are configured in `src/shared/config/sto-rules.json`. Keep that config portable; do not put
local absolute paths there.

## Report Editing Rules

- Keep the report modular: metadata, referat, intro, data, methodology, results, discussion, conclusion, sources.
- Every table and figure must be mentioned in the text before it appears.
- Use en-dash `–`, not em-dash `—`.
- Use BibTeX cite keys in text: `[@key]` or `[@key1; @key2]`. Do not write source numbers like `[1]` manually in source Markdown.
- Do not use `[0]` citations.
- Keep `91_sources.md` as an empty `sto_bibliography` container; unused entries may remain in `references.bib`.
- Choose fields by source type and the applicable description scheme in the bibliography workflow. Books use total
  extent; articles and collection parts use page ranges or a verified article number. Explain genuinely missing
  conditional data after checking the source; do not invent place, publisher or year.
- Store DOI values without `https://doi.org/`; English descriptions should have `langid = {english}`. Network resources
  need their actual URL and access date (`urldate = {YYYY-MM-DD}`); online access does not erase the publication type.
- For `lab`, sources are optional until the first `[@key]` citation. After adding a citation, add `references.bib` and a
  `СПИСОК ИСПОЛЬЗОВАННЫХ ИСТОЧНИКОВ` structural section unless config explicitly says otherwise.
- Keep title-page frontmatter aligned with the selected profile: `lab` should say laboratory work, `coursework` should
  say course work, and `nir` should say NIR/research work. `semester` and `year` must be numbers; `specialtyCode` should
  look like `01.03.02`.
- Use `\begin{sto_list}` / `\begin{sto_enum}` for lists. Add an introductory sentence ending in `:` or `.`, do not leave
  a trailing preposition before the list, do not write `1).`, keep markers sequential, do not mix marker styles at one
  indentation level, and make the last list item end with a period.
- Avoid bold Markdown outside `01_referat.md`; the parser treats bold in regular text as an STO violation.
- Put code and technical file-size audit details outside the final report unless they are substantively needed.
- After a block formula immediately followed by a structured `где $x$ – ...` explanation, put a comma before the equation label and do not write `где:`. Separate consecutive block formulas with a comma or semicolon. In LaTeX
  formulas, write upright functions as commands (`\sin`, `\ln`, `\max`) and use `\ldots`, `\dots` or `\cdots` instead
  of raw `...`. Do not use raw `×`, `∙` or `…`; do not put `\cdot` between a number and a letter symbol.
- Prefer Russian terms in the report when a standard Russian equivalent exists, and always use authentic domain terminology established in Russian academic literature and engineering practice: never replace standard domain/CS/ML terms (`ансамбль`, `ветви ансамбля`, `признаки`, `валидационный AP`, `пропуски в отдельных ячейках`, `самоконтролируемое предобучение (SSL)`, `правило подстановки фоновых значений`) with awkward calques, colloquialisms, or artificial synonyms, never introduce 1st-person «мы» or conversational filler ("5th-grader" simplification) just to lower detector scores, and never chop sentences into telegraphic fragments. Equally, avoid dense passive-reflexive `-ся` chains (`задаются`, `проверяются`, `вычисляется`, `сохраняются`), multi-word genitive noun stacks, 3-clause parallel triplets, and textbook LLM meta-narration (`На первом шаге… Затем… Наконец…`, `Следующий этап…`, `Детализация блока…`). Instead, write authoritative impersonal Russian engineering prose (СТО / ГОСТ 7.32): use indefinite-personal active 3rd-person plural (`оценивают`, `выбирают`, `проверяют`, `хранят`, `вычисляют`), concrete technical subjects with direct transitive verbs (`Приложение проверяет…`, `Связи классов ограничивают…`), verb clauses instead of abstract nominalizations, varied figure-caption openings, and sentence-length contrast. Before final Word COM acceptance, run an independent Russian scientific-register, terminology, and contract QA audit on all modified `.md` modules so detector optimization never degrades factual precision or ГОСТ 7.32 structure.
- Do not use unknown `\begin{...}` environments; add them to `sto-rules.json`, parser handling, tests, and README
  together if support is needed.

## Code Change Rules

- Keep generator changes in the existing architecture: TypeScript builds the DOCX, Python `scripts/sto_post_build/` only fixes Word-specific post-processing issues and exports PDF. Keep `scripts/post_build.py` as a thin compatibility entrypoint.
- Respect the FSD-like layers: `app` orchestrates, `features` implement report-building capabilities, `entities` hold
  domain types, `widgets` hold large DOCX blocks, `shared` holds infrastructure/config/validators.
- Run `npm run fsd:check` after moving files across layers or changing imports.
- Add or update checks in `tests/source-preflight/` for source Markdown problems and
  `tests/validator/` plus `src/shared/lib/sto-validator.ts` for generated DOCX XML problems.
- Put reusable STO constants into `src/shared/config/sto-rules.json` when they are stable and portable. Keep
  report-specific values in report files, not in shared config.
- Put report-type behavior into `src/shared/lib/report-config.ts` profiles or `report.config.json`, not into ad hoc
  checker branches.
- Do not import the `vkr-author` Pandoc/Lua pipeline into this repository unless the user explicitly asks for a second
  build system.

## vkr-author Lessons

Read `references/vkr-author-adapted-features.md` when deciding whether a `vkr-author` feature belongs here. The short
version:

- Adopted: repeated table headers, image centering/width checks, dirty field checks, source Markdown checks for hanging
  references, em-dash, `[0]`, bold, missing images, unsupported STO environments, formula punctuation, tabs, and empty
  DOCX table cells.
- Not adopted: Pandoc/Lua build pipeline, empty-alt-image rule, Beads task workflow, and Claude-specific project
  scaffolding.
