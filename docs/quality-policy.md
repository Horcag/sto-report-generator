# Quality policy

The portable quality gate verifies source, TypeScript, Python, package, and documentation checks on GitHub-hosted runners. It does not treat GitHub-hosted Windows as proof that Microsoft Word is installed or that Word pagination is authoritative.

## Documentation links

`scripts/quality/check_markdown_links.py` checks local Markdown link targets in the root README plus `docs/` and `tests/` documentation. It deliberately does not make network requests, inspect report source Markdown, or parse fenced code examples. It accepts remote `http`, `https`, `ftp`, `mailto`, `tel`, and `data` links; those need separate availability monitoring if they become release-critical.

Run it locally with:

```powershell
uv run python scripts/quality/check_markdown_links.py --root .
```

## Report gallery freshness

`npm run gallery:check` verifies the public gallery input hashes, every PNG, the corpus inventory and every page in the Markdown index. It runs inside `ci:check`, including the release artifact workflow. Changes to rendering code, dependencies, package version or public corpus require `npm run gallery:update` and committing the resulting gallery. Checking needs neither Word nor PyMuPDF; regeneration uses installed Word through the bounded acceptance launcher. See [the gallery workflow](gallery-workflow.md).

## Native Word acceptance

`.github/workflows/native-word-acceptance.yml` is started manually before a release or document handoff. Its job is constrained to a runner carrying all of these labels: `self-hosted`, `windows`, and `word`. The `word` label is an operator-maintained assertion that Microsoft Word is installed and permitted for COM automation. License state from `vnextdiag.ps1` and `OSPP.VBS` is diagnostic evidence rather than a gate; the actual capability checks decide acceptance.

The workflow builds the `example` document without a Word post-build, calls `accept-word` against the installed Word COM server, verifies its acceptance manifest, and uploads the accepted DOCX, PDF, and JSON manifest. The command first tries background automation in the current interactive Windows session and falls back to visible Word only when necessary. It keeps the user's current Windows default printer so pagination and PDF export use the same layout environment as ordinary desktop Word. The manifest proves the completed interaction mode, attempted modes, unchanged printer state, Word version, source and output hashes, valid PDF signature, installed Times New Roman font, required style checks, and stable pagination after reopening the accepted DOCX.

If Word saves and paginates the DOCX but its PDF subsystem times out, the command still fails. It preserves the partial accepted DOCX and writes a failure manifest with the completed capability checks, page count, both attempt diagnostics, the non-blocking Office license warning, and printer-restoration evidence. A partial manifest never represents an authoritative acceptance pass. A successful manifest has `status: accepted` and `execution.processCleanupVerified: true`; `pendingCleanup` is not a completed acceptance. Cleanup runs after successful attempts as well as failures, and preserves recovery receipts when process termination cannot be verified.

This is a manually requested release/acceptance signal, not a push or pull-request gate. Do not expose the self-hosted runner to untrusted code, do not add this job to GitHub-hosted CI, and do not infer Word availability from a `windows-latest` runner label. The Word step has a bounded timeout because Microsoft does not support unattended Office automation as a server-side workload.

## Pull-request gate

`npm run ci:check` is the portable gate used on Linux, Windows, and macOS. It checks formatting, ESLint, TypeScript, FSD boundaries, policy tests, coverage, package contents (with `--content-only`, because `run_portability_tests.ts` already audits the portable example inside the test suite), file sizes, local Markdown links, spelling, the npm audit, and gallery freshness. Python formatting, Ruff, MyPy, and Python tests run immediately afterwards.

JavaScript coverage is measured against committed line, function, and branch thresholds. A narrowly scoped Windows line threshold records c8's platform-specific instrumentation result without weakening Linux or macOS. Threshold changes must be reviewed as policy changes; ordinary feature work should add tests instead of lowering them.

The file-size policy blocks new source files above 500 lines and prevents known oversized files from growing. Run `npm run check:file-size -- --update-baseline` only when an oversized file was reduced or removed and the updated baseline is intentionally part of the change.

The pre-push hook runs `npm run quality:fast` from an exported snapshot of the prepared Git index: the same static, policy, parallel test, package-content, link, spelling, security, gallery, and Python checks, without `c8` V8 coverage overhead. Full `c8` coverage remains enforced by `npm run ci:check` and GitHub Actions CI. Unstaged work is neither tested nor modified, so a passing hook means the exact content about to be pushed passed the gate.

GitHub Actions syntax is checked separately with pinned actionlint. `.github/actionlint.yaml` declares the intentional `word` label used by the self-hosted acceptance runner; it contains no ignored diagnostics.

## Dependency maintenance

Routine version-update PRs are disabled for npm, Python, and GitHub Actions with
`open-pull-requests-limit: 0`. Review dependency upgrades in batches, run the full
quality gate, and regenerate the public gallery through native Word acceptance
before merging. A package or lockfile change invalidates the gallery fingerprint,
so a dependency PR cannot be automatically merged on portable checks alone.

Dependabot security-update PRs remain enabled; npm and Python security updates
are grouped per ecosystem.
Security findings remain blocking engineering work even when an automated update
is not available. Security updates still require the same quality and gallery checks.

Steiger stays at exactly `0.7.0`: its Zod 4 security compatibility patch validates
that version and the upstream file hash. Dependabot ignores Steiger minor and major
version updates until the patch is deliberately ported and its regression tests pass;
see [the security audit](audits/2026-10-24-steiger-zod.md).
