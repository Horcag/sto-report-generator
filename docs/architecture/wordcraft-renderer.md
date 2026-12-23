# Experimental Wordcraft PDF renderer

<!-- cspell:words PAGEREF STYLEREF harfrust -->

Wordcraft is an optional local renderer. The TypeScript generator remains the owner of DOCX structure,
STO styles, bibliography and OMML. Wordcraft does not replace the Markdown parser, XML validator or
the separate Microsoft Word acceptance command.

## Runtime contract

- Supported CLI: **0.21.0**, release commit `261c6192c03d90fe6de6ca2ccd4beae37f865159`.
- Install `wordcraft-cli` from its [official release](https://github.com/storytold/wordcraft/releases/tag/v0.21.0).
  Use `PATH`, `WORDCRAFT_CLI`, or the `--wordcraft` argument. Nothing is downloaded at render time.
- Run `uv sync` in the generator installation directory. The renderer executes that directory's
  `.venv` Python directly; the helper uses the existing XML/statistics package and never invokes COM.
- Select `--renderer wordcraft` for `generate`, `audit` or `preview`. The existing portable default
  and LibreOffice preview default remain available. Word COM post-build cannot be combined with Wordcraft.
- The default outputs are `report.wordcraft.pdf` and `report.wordcraft.json`. A `--pdf` override derives
  its JSON path from the chosen PDF basename. Rendering never writes back to the source DOCX.
- `--font-dir /path/to/fonts` or `WORDCRAFT_FONT_DIR` supplies local font files for `generate`, `audit`
  and `preview`. `--strict-fonts` rejects unavailable families or font requirements that preflight
  cannot verify. These controls apply only to the Wordcraft renderer.
- Adapter `--strict-fonts` checks font families; it is distinct from upstream CLI `--strict`
  on `convert` and `render`. The adapter does not claim upstream strict checks for `run` or `script`.

Wordcraft 0.21.0 updates `craft-libs` (`21804e1e`) and `harfrust` (`0.15`), keeps
heading numbers in PDF bookmarks, preserves inline picture hyperlinks in PDF output,
aligns tabs past the right indent, picture-only `atLeast` line spacing, exact row
heights below 4 pt and section-ending empty paragraphs closer to Word, and tightens
fallback matching for monospace and missing fonts. The CLI now prints `wrote ...`
confirmations on `stdout`; the adapter still explicitly updates fields and prepares
the TOC on a copy. See the [0.21.0 audit](../audits/2026-12-23-wordcraft-0210.md)
for the matched inputs, layout measurements, and remaining differences with Word.

## Render sequence

1. Check executable version and output destinations.
2. Create a temporary directory beside the output, preserving the original DOCX hash.
3. Rebuild a temporary copy from the original for each iteration. Fill statistic placeholders with
   the existing count/pluralization rules, including placeholders split across XML runs.
4. Query the engine's font catalog. Select local files for missing families when supplied, load them,
   query the catalog again, and enforce strict mode when requested. Reuse the selected fonts in every
   layout, field-update and export command.
5. Run `references.updateFields` explicitly. A plain Wordcraft `convert` does not rebuild TOC entries.
6. Probe supported numbered tables on physical pages, split at safe row boundaries, add continuation
   captions and repeated headers, and refresh fields after each layout change.
7. Reopen the staged document to measure layout pages, export PDF, and repeat the layout measurement.
   Use `document.layout` when loading explicit fonts; otherwise use `info`.
8. Repeat from the original source with the measured page total, for at most three iterations,
   until the inserted total agrees.
9. Check the PDF signature, source hash and loaded font hashes, publish the PDF and JSON, and remove
   staging on success or failure.

One 300-second budget covers version lookup, preparation, font loading, field updates, table probes
and exports. Individual
CLI calls are synchronous, use argument arrays without a shell, and are terminated on timeout.
Existing PDF/JSON outputs survive a failed conversion. This is a bounded synchronous launcher;
it does not start the desktop app or an MCP server.

The manifest records `experimental: true`, `wordAccepted: false`, source/PDF SHA-256 hashes,
the CLI version, warnings, font evidence, table operations and the final layout count.
`pageCountSource` is `"wordcraft-info"` or `"wordcraft-document-layout"`;
`pdfPageCountVerified: false` marks independent PDF inspection as unperformed.
Before/after layout counts are a stability check on the staged DOCX; they are not PDF page counts.

## Font controls

Preflight inspects document defaults, used style chains, direct formatting, supported theme references
and mathematical font requirements. It queries `font.list` in Wordcraft; system font substitution
tools do not establish which families the engine can use. Without strict mode, missing or unresolved
requirements produce warnings in the manifest.

The optional font directory supplies TTF, OTF or TTC files. Family metadata determines which files
can supply missing families; filenames alone are insufficient. Already available families are left
in the engine catalog. Selected files load into each CLI invocation with `font.add`; no fonts are
installed globally. A collection may expose additional families, so the engine catalog is checked
after loading. The manifest records loaded file paths and SHA-256 values. Font commands travel in
bounded JSON scripts, avoiding the Windows command-line length limit.

Strict mode proves only the supported family requirements and their availability. It does not
certify font selection for every glyph, mathematical metrics, embedded/SVG fonts or Word layout parity.
Keep licensed font files local and inspect the resulting PDF resources when comparing renderers.

Wordcraft 0.17.0 can resolve semicolon-separated LibreOffice family lists during DOCX import.
The adapter still treats an `rFonts` family value as a literal family in preflight and local-file
selection; it does not explicitly resolve those lists. That upstream feature is untested through
strict adapter font checks. Use an explicit verified family for that contract.

## Table continuation controls

The adapter recognizes top-level numbered data tables with an immediately preceding Russian caption
such as `Таблица 1 – ...` or `Продолжение таблицы 1`. Formula layout tables are excluded.
Supported tables have a contiguous repeated-header prefix and directly addressable cell paragraphs.
Multiple paragraphs per cell and horizontal spans are inspected; a continuation cannot cut a vertical
merge group. Nested tables and ambiguous containers are reported as unsupported and left unsplit.

For each candidate, `caret.set` and `document.layout` probe paragraph starts and ends in every cell.
The zero-based physical page index determines boundaries, independently of displayed page numbers.
The staged table is split only at verified safe row boundaries, with a cloned repeated header and
continuation caption. Table hashes and row counts guard each mutation. A table whose first row group
cannot fit the remaining space may be moved to a new page. An oversized row/group or a missing layout
response fails rendering rather than accepting an unverified split. Pagination is bounded to 64 splits.

The manifest's `tables` object reports splits, verified tables and warnings. Unsupported structures
do not gain a verification claim from a successful export. These repairs affect the staged copy;
they do not establish equivalence with Word's table layout or prove multi-section rendering fidelity.

## SVG fallback contract

SVG figures retain their vector source and require a real PNG companion. The figure planner uses
an explicitly configured `fallback`, or the adjacent PNG with the same basename. It validates
PNG content, aspect ratio and figure quality, records source/fallback hashes, and preserves figure
settings and SVG baseline diagnostics. Missing or invalid companions fail the build. See
[figure controls](../figure-controls.md) for configuration and quality policies.

The integrated renderer uses this existing contract. It does not create PNG companions or install
an SVG rasterization engine. The earlier experimental automatic rasterization was removed when
integrating with the current figure planner, which already rejects SVG bytes mislabeled as PNG.
Wordcraft preparation also rejects malformed PNG media from older DOCX files and asks for a rebuild
rather than silently exporting a missing figure. Keep source and companion assets together.

## Math environment boundary

The live matrix control exposed a parser defect: `\\begin{bmatrix}` inside math was classified as an
unsupported STO environment. Parser start detection and source preflight now share a math/code mask
that preserves source offsets, escapes and line breaks. Unknown environments outside math still fail
with the original source line number. A lexer-local adapter guards Marked 18's clipped `start`
callback; an explicit regression tests that dependency behavior.

See the [user compatibility matrix](../wordcraft-compatibility.md) and
[0.9.0 comparison audit](../audits/2026-10-21-wordcraft-090.md) for measured Word and platform differences.

## Compatibility boundaries

- Wordcraft is alpha. Its documentation records pagination and format-fidelity gaps.
- OMML parsing/preservation does not prove the same equation layout as Word. Check fractions,
  radicals, matrices, accents, indices, operators, inline math and equation numbers visually.
- TOC/TC support exists, but complex field switches and multi-section documents need representative tests.
- Headers, table splitting and repeated headers need rendered checks, beyond valid XML.
- Embedded DOCX fonts and SVG fonts have separate behavior. Record installed fonts when comparing pages.
- PDF signature checks do not prove complete content. Compare actual page count, searchable text,
  figure presence and rasterized pages with an independent PDF reader.
- `--validate` checks the original generated DOCX, not Wordcraft's temporary rewritten copy.
- Successful Wordcraft export is not Microsoft Word acceptance. Use `npm run accept:word -- <docx>`
  when the target requires a Word-produced accepted DOCX/PDF.

## Verification

The normal test runner includes fake-CLI failure, timeout, field-order, convergence, version and
source-preservation checks, workflow/config tests, figure planning/PNG validation, and math boundary
regressions. Executable-fixture tests report platform skips explicitly. Python tests exercise
run-split statistics and media validation.

Run the opt-in live suite with an installed supported CLI:

```sh
npm run test:wordcraft
```

It uses disposable public fixtures and removes its outputs by default. For independent PDF inspection,
set `WORDCRAFT_TEST_OUTPUT` to a new directory under managed scratch. An existing destination is
rejected; explicitly retained artifacts remain the caller's cleanup responsibility.
It does not download Wordcraft or claim
independent PDF/Word acceptance. The controls include `example`, a 90-row extension of
`tests/fixtures/dotm-word-corpus`, and `tests/fixtures/wordcraft/math-controls.md` (fractions, radicals,
accents, sums, integrals, a matrix and appendix TOC fields). Matrix sizes through 8x8, rectangular/nested matrices, the three-section
control and release-sensitive run/tab/equation-array controls also run in the live suite.
The 0.13.2 spanning-cell fixture adds preferred-width, automatic-width and text-minimum
controls with explicit XML checks and independent PDF width measurements in its audit.
The normal quality gate separately checks release fixture XML for both style presets, including
direct OMML placement without synthetic wrapper elements.
The live suite also injects a stale cached TOC result, marks the TOC dirty, runs the installed
field updater and checks numbered entries, field boundaries, cleared dirty state and source preservation.
The style corpus has deliberate source-preflight violations, so exercise its raw build for
renderer comparisons rather than reporting a successful source audit.

The [17 October audit](../audits/2026-10-17-wordcraft.md) records the 0.7.0 integration.
The [0.8.0 audit](../audits/2026-10-18-wordcraft-080.md) records the upgrade comparison, independent
PDF inspection and remaining acceptance boundaries.

## Corpus provenance and PDF comparison

`scripts/quality/check_renderer_parity.py` compares a frozen corpus using an accepted Word receipt
and a Wordcraft manifest for the same source DOCX. Create a corpus JSON beside the artifacts:

```json
{
	"cases": [
		{
			"id": "public-example",
			"sourceDocx": "report.docx",
			"wordManifest": "report.acceptance.json",
			"wordcraftManifest": "report.wordcraft.json",
			"anchors": ["СОДЕРЖАНИЕ"]
		}
	]
}
```

Paths are relative to the corpus file; receipt artifact paths resolve relative to their receipt.
The checker accepts Windows paths through WSL translation when running in WSL. It requires an
accepted Word desktop receipt, stable saved/reopened pagination and verified process cleanup.
Both receipts must identify the same source hash, and recorded source/PDF paths must contain the
expected bytes. It checks PDF signatures, snapshots receipt and corpus hashes, and checks artifact
hashes again after comparison. Output cannot overwrite an input JSON, DOCX or PDF, including aliases.

Use a Python runtime with the optional pypdf, PDFium and Pillow inspection packages:

```sh
python scripts/quality/check_renderer_parity.py corpus.json --output parity.json
```

The checker reuses `compare_renderer_pdfs.py` for independent PDF page counts, geometry, normalized
text, resources, literal anchor rectangles and streamed raster comparison. Default resolution is
96 DPI with channel tolerance 16; `--dpi 72` is also supported. Results retain warnings about font
availability separately from measured page differences. Exit codes are 0 for observed equality of
all recorded checks, 1 for measured differences, and 2 for invalid provenance or unavailable comparison.
An output report may contain extracted text; keep private corpora and their reports private.

This checker neither launches Word nor grants Word acceptance. Its equality result covers the exact
frozen corpus and measurements only. Changes to TOC semantics, fonts or layout still need fresh
accepted Word receipts for their exact source DOCX before a new comparison can establish an outcome.

## Upstream evidence

- [Versioned field update implementation](https://github.com/storytold/wordcraft/blob/v0.17.0/crates/engine/src/cmd/references.rs).
- [Wordcraft known gaps](https://github.com/storytold/wordcraft/blob/v0.17.0/docs/gaps.md).
- [Layout compatibility](https://github.com/storytold/wordcraft/blob/v0.17.0/docs/layout-parity.md).

Wordcraft is MIT OR Apache-2.0; bundled assets retain their own licenses. No Wordcraft source or
binary is included in this repository. Native libraries and resources are not a guarantee of fidelity.

## 0.10.0 comparison and background Word acceptance

The [0.10.0 audit](../audits/2026-10-23-wordcraft-0100.md) separates upstream release fixes
from measured changes on frozen source documents. Known math spacing and pagination differences remain.

Use `npm run accept:word -- report.docx --background-only` when foreground Word is unwanted.
This mode makes one background attempt with a 300-second deadline and never retries interactively.
It records the selected mode and exact-process cleanup in the acceptance receipt. Failure to clean up
retains the request evidence and records `processCleanupVerified: false`.
The automatic mode retains a 45-second initial deadline for small documents and 300 seconds for
large table-heavy documents, followed by its existing interactive fallback.

`background-only` avoids foreground automation; it still uses the installed Word COM server.
No Computer Use, keyboard/mouse automation or desktop focus is needed.

## 0.11.0 acceptance

The [0.11.0 audit](../audits/2026-10-26-wordcraft-0110.md) uses matched current inputs
for both engine versions. The raw retained-control TOC defect remains; the staged-only
workaround and strict field-span checks are retained. Word PDF image modes and rejection
of nonconforming legacy table headings are explicit comparison boundaries.

The current generator accepts valid PNG decoded rows up to 128 MiB after checking exact
noninterlaced or Adam7 output size before inflation. Larger inputs fail explicitly;
images are never silently resized to satisfy this validation budget.

## 0.12.0 acceptance

The [0.12.0 audit](../audits/2026-10-28-wordcraft-0120.md) compares frozen current
inputs with both engine versions and native Word. New public controls exercise NBSP,
zero-width bookmarks and both explicit `doNotExpandShiftReturn` settings. The semantic
TOC import workaround remains necessary; no general math-leading fix is assumed.

## 0.13.2 acceptance

The [0.13.2 audit](../audits/2026-11-01-wordcraft-0132.md) compares the same frozen
DOCX bytes with 0.12.0 and 0.13.2, then separates native Word and native Windows
results from upstream release claims. The historical audits retain their original
version and input boundaries. MathLeading proposal #2674 is not part of this release;
a general equation-spacing or matrix fidelity fix is not established by the upgrade.
The thirteen previous inputs remain byte-identical between engines (235 pages).
The new spanning-cell control moves preferred column widths closer to Word while
its two automatic-width controls remain unchanged. All fourteen inputs match
byte-for-byte between Linux/WSL and native Windows in 0.13.2 (236 pages).
Twelve fresh Word receipts cover 145 pages versus 144 engine pages; the coursework
still occupies 69 versus 68 pages. Equal platform output does not establish Word parity.

Large-document and explicit background-only acceptance use a 300-second per-attempt
budget. The 0.13.2 audit observed the large coursework save/reopen and PDF export
finish within the previous 180-second budget, but final table verification exceed it,
including a serial retry. The extended budget covers that final verification; small
automatic attempts retain 45 seconds and the outer cleanup watchdog remains bounded.

## 0.14.0 comparison boundary

The [0.14.0 audit](../audits/2026-11-02-wordcraft-0140.md) separates upstream
pagination, TOC/PAGEREF and footer changes from measured behavior on frozen DOCX
inputs. The heading pagination change targets a three-line following paragraph;
it does not establish a heading-to-table fix. The release does not change the
math/matrix layout, table or font implementations. MathLeading proposal #2674
remains outside the release. The historical audits retain their original input
and version boundaries.

Release controls independently measure the three-line heading boundary with widow
control on/off and one fewer filler paragraph, plus undefined/defined/direct footer
style sizes. A direct TOC probe verifies two bookmark-targeting PAGEREF fields,
including persistence after save/reopen and field update. The raw TOC field-span
defect persists in both versions; strict prepared-copy checks still require the
existing staging workaround. The Word launcher updates the whole TOC, so it does
not prove isolated PAGEREF-only refresh behavior after a heading moves.

The nineteen-input comparison has 248 pages per engine version. Only the positive
widow and undefined-style PDFs change; the other seventeen remain byte-identical.
All nineteen 0.14.0 PDFs match byte-for-byte between Linux/WSL and native Windows.
Seventeen fresh Word acceptances cover 157 pages versus 156 engine pages; the two
legacy inputs remain outside fresh Word acceptance. Linux loaded-font hashes agree
between versions. Native Windows catalog font-file hashes are not independently
verified. Current generator fixes are shared by both compared engine versions.

## 0.15.0 comparison boundary

The [0.15.0 audit](../audits/2026-11-03-wordcraft-0150.md) distinguishes upstream
changes to tab leaders, split table rows, header placement and DOCX import from
measured behavior. The official release is used without an engine fork. Its
comparison has no math/matrix implementation changes; the same-font change in
#5167 affects tests only. Neither change establishes a formula or font-selection
improvement.

The picture-row fix still permits oversized rows to split. The oversized-picture
control regresses from four to five pages in 0.15.0 on both measured platforms,
versus three in accepted Word output: its 700-pt image exceeds the 648-pt body
area. Resize table-cell images to the available body height and rebuild; the
integration introduces no engine fork or oversized-row repair. The split-row
vertical-alignment fix uses the first page fragment and does not replace the
adapter's safe-boundary checks or establish parity for all table structures.
Upstream `altChunk` import does not add HTML/RTF input or `altChunk` generation to
this project. Native macOS remains untested; upstream CI is a separate boundary.

The direct TOC probe retains two bookmark-targeting PAGEREF fields and their
save/reopen/update behavior in both versions. The raw field-span defect remains;
prepared-copy checks pass while preserving the source, so the TOC staging
workaround is retained. The header-anchor change uses the rendered body top for
`relativeFrom=Margin` header objects; it does not relocate the body boundary.

The final thirty-input corpus has 269 pages in 0.14.0 and 270 in 0.15.0:
twelve PDFs are byte-identical and eighteen change. All thirty 0.15.0 PDFs match
byte-for-byte between Linux/WSL and native Windows. Twenty-eight fresh accepted
Word inputs cover 177 Word pages versus 177 old-engine and 178 new-engine pages;
two legacy inputs remain outside fresh Word acceptance. The extra engine page is
the oversized-picture regression. Page-wide raster means are not quality scores;
unmatched pages contribute zero and can conceal a pagination regression.
Historical acceptance counts remain specific to their original versions and
source hashes.

## 0.16.0 comparison boundary

The [0.16.0 audit](../audits/2026-11-09-wordcraft-0160.md) covers the full official
0.15.0-to-0.16.0 gap, including 0.15.1 and 0.15.2. The renderer uses the official
stable engine without a local fork. Upstream field, section, tab and image fixes
require separate rendering evidence for the generator's actual DOCX inputs.
Paragraph vertical alignment round-tripping is distinct from layout support;
MATH-record reuse and matrix limits do not establish formula fidelity.
The direct field control confirms output-only SEQ/STYLEREF/plain-REF refresh and,
after explicit update, corrected numeric REF `\n`/`\w` results beyond the prior
adapter call. Relative `\r` still returns full context where Word returns `(a)`.
The math-layout implementation is unchanged; the formula, math-and-appendix and
matrix controls have zero measured text, geometry and raster differences between
engines despite different PDF bytes.

The existing TOC staging workaround and source-preservation checks remain in
place. The fresh direct TOC probe retains two PAGEREF fields through reopen/update,
but the raw field-span check still fails while prepared-copy checks pass.
The fresh oversized-picture control remains five pages in both engines versus
three in Word; the prior regression is not fixed.

The fresh thirty-six-input corpus has 280 pages per engine; twenty inputs have
unchanged observed text, geometry and raster output, although all PDF bytes differ.
All thirty-six 0.16.0 PDFs match byte-for-byte between Linux/WSL and native Windows.
Thirty-four fresh accepted Word inputs have 187 Word pages versus 188 per engine;
two legacy inputs remain engine-only. Matching platform output does not establish
Word parity. Native macOS rendering remains untested; upstream code and CI coverage are separate evidence.

## 0.17.0 comparison boundary

The [0.17.0 audit](../audits/2026-11-09-wordcraft-0170.md) compares the exact
0.16.0 and 0.17.0 source trees. The release body is cumulative from 0.15.1;
the divergent GitHub comparison's 329 ahead commits are not 329 newly introduced
fixes. Production blob differences determine the scope of this upgrade.
The official engine is used without a local fork.

Source changes cover Word TOC gallery imports, ordinary superscript/subscript
sizing, final Normal paragraphs in table cells, nested row split prevention,
continuous-section page breaks, sequence-field output counting, lowered pictures,
dot/parenthesis wrapping, fallback fonts and PDF author privacy. Each needs a
representative rendering control before claiming Word parity.

Core math layout and DOCX math reading/writing are unchanged. Ordinary run sizing
can indirectly affect runs that host math; this is not a new matrix algorithm or
a general equation-spacing fix. Previous 0.16.0 measurements remain historical.
Fresh formula-layout, math-and-appendix and matrix PDFs are byte-identical
between 0.16.0 and 0.17.0, with 4, 5 and 4 pages respectively in both engines
and Word. The coursework remains 68 engine pages versus 69 in Word; the
oversized-picture control remains five versus three. The forty-two-input corpus
has 291 old-engine pages and 293 new-engine pages: thirty-five PDFs are
byte-identical and seven change. The two extra pages correct continuous-section
and nested-table pagination to match Word. All forty-two new-engine PDFs match
byte-for-byte between Linux/WSL and native Windows. Forty fresh accepted Word
inputs cover 200 Word pages versus 199 old-engine and 201 new-engine pages;
two legacy inputs remain engine-only. The audit records exact-process cleanup
and a separate five-document Word gallery refresh; neither expands the measured
corpus or establishes general Word identity.
The fresh direct TOC probe still fails the raw field-span check while the
prepared copy passes. The existing TOC preparation remains in the adapter.
Native macOS rendering remains untested; upstream CI is separate evidence.
