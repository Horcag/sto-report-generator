import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const tsxDistDir = path.dirname(require.resolve('tsx/cli'));
const tsxNodeArgs = [
	'--require',
	path.join(tsxDistDir, 'preflight.cjs'),
	'--import',
	pathToFileURL(path.join(tsxDistDir, 'loader.mjs')).href,
];

const tests: string[][] = [
	['tests/generator/strict_sto_test.ts'],
	['tests/generator/strict_sto_xml_test.ts'],
	['tests/workflow/strict_preset_config_test.ts'],
	['tests/workflow/word_acceptance_strict_test.ts'],
	['tests/figures/planning_tests.ts'],
	['tests/figures/png_validation.test.ts'],
	['tests/figures/svg_baseline.test.ts'],
	['tests/figures/inspector.test.ts'],
	['tests/figures/document_policy_tests.ts'],
	['tests/figures/svg_shapes_tests.ts'],
	['tests/workflow/word_acceptance_figures_test.ts'],
	['tests/workflow/word_acceptance_shapes_test.ts'],
	['tests/source-preflight/run_source_preflight_tests.ts'],
	['tests/source-preflight/table_regressions_test.ts'],
	['tests/source-preflight/formula_punctuation_test.ts'],
	['tests/source-preflight/formula_semantics_test.ts'],
	['tests/source-preflight/regression_checks.ts', 'example'],
	['tests/source-preflight/masking_regression_test.ts'],
	['tests/source-preflight/math_environment_preflight.test.ts'],
	['tests/source-preflight/appendix_heading_warning.test.ts'],
	['tests/parser/run_parser_tests.ts'],
	['tests/parser/table_layout.test.ts'],
	['tests/parser/table_headers.test.ts'],
	['tests/parser/math_environment.test.ts'],
	['tests/parser/formula_layout.test.ts'],
	['tests/shared/run_math_converter_tests.ts'],
	['tests/shared/run_math_matrix_tests.ts'],
	['tests/shared/run_math_system_tests.ts'],
	['tests/shared/table_merge.test.ts'],
	['tests/shared/table_fit_font.test.ts'],
	['tests/shared/dependency_security_tests.ts'],
	['tests/shared/steiger_zod_security_test.ts'],
	['tests/validator/run_validator_tests.ts'],
	['tests/validator/drawing_shapes_test.ts'],
	['tests/validator/formula_layout_test.ts'],
	['tests/validator/table_layout_test.ts'],
	['tests/validator/table_cells_test.ts'],
	['tests/validator/template_style_conformance_test.ts'],
	['tests/validator/dotm_style_contract_test.ts'],
	['tests/validator/template_style_application_test.ts'],
	['tests/generator/run_generated_docx_validation.ts'],
	['tests/generator/table_spacing_test.ts'],
	['tests/workflow/run_portability_tests.ts'],
	['tests/workflow/run_word_renderer_tests.ts'],
	['tests/workflow/word_pdf_quality_config_test.ts'],
	['tests/workflow/formula_punctuation_generate_test.ts'],
	['tests/workflow/run_libreoffice_preview_tests.ts'],
	['tests/workflow/run_wordcraft_fonts_tests.ts'],
	['tests/workflow/run_wordcraft_font_files_tests.ts'],
	['tests/workflow/run_wordcraft_command_tests.ts'],
	['tests/workflow/run_wordcraft_table_tests.ts'],
	['tests/workflow/run_wordcraft_layout_tests.ts'],
	['tests/workflow/run_wordcraft_sections_tests.ts'],
	['tests/workflow/run_wordcraft_release_tests.ts'],
	['tests/workflow/run_wordcraft_0120_fixture_tests.ts'],
	['tests/workflow/run_wordcraft_0132_fixture_tests.ts'],
	['tests/workflow/run_wordcraft_0140_fixture_tests.ts'],
	['tests/workflow/run_wordcraft_0150_fixture_tests.ts'],
	['tests/workflow/run_wordcraft_0160_fixture_tests.ts'],
	['tests/workflow/run_wordcraft_0170_fixture_tests.ts'],
	['tests/workflow/run_wordcraft_0181_fixture_tests.ts'],
	['tests/workflow/run_wordcraft_fields_tests.ts'],
	['tests/workflow/cli_args.test.ts'],
	['tests/workflow/run_wordcraft_renderer_tests.ts'],
	['tests/workflow/run_wordcraft_workflow_tests.ts'],
	['tests/workflow/run_ci_configuration_tests.ts'],
	['tests/workflow/run_word_acceptance_tests.ts'],
	['tests/workflow/word_pdf_quality_test.ts'],
	['tests/workflow/word_builtin_styles_test.ts'],
	['tests/workflow/run_referat_statistics_tests.ts'],
	['tests/workflow/run_word_acceptance_launcher_tests.ts'],
	['tests/workflow/word_acceptance_integrity_test.ts'],
	['tests/workflow/word_acceptance_tables_test.ts'],
	['tests/generator/title_page_metadata_test.ts'],
	['tests/generator/metadata_author_test.ts'],
	['tests/generator/compact_lab_title_page_test.ts'],
	['tests/generator/front_matter_docx_test.ts'],
	['tests/scaffold/run_scaffold_tests.ts'],
	['tests/bibliography/bib-gost.test.ts'],
	['tests/bibliography/bib-areas.test.ts'],
	['tests/bibliography/bib-evidence.test.ts'],
	['tests/bibliography/bib-reconciliation.test.ts'],
	['tests/bibliography/bib-dataset-lookup.test.ts'],
	['tests/bibliography/bib-presentation.test.ts'],
	['tests/generator/toc_regression.ts'],
	['tests/generator/list_numbering_test.ts'],
	['tests/generator/run_generator_snapshot_test.ts'],
	['tests/quality/lcov_gate.test.ts'],
];

// Dispatch known heavier suites first to reduce tail latency in worker pool.
const PRIORITY_TESTS = new Set([
	'tests/workflow/run_word_acceptance_tests.ts',
	'tests/scaffold/run_scaffold_tests.ts',
	'tests/validator/run_validator_tests.ts',
	'tests/workflow/run_wordcraft_layout_tests.ts',
	'tests/workflow/run_wordcraft_renderer_tests.ts',
	'tests/workflow/strict_preset_config_test.ts',
	'tests/workflow/word_pdf_quality_config_test.ts',
	'tests/workflow/formula_punctuation_generate_test.ts',
	'tests/workflow/run_wordcraft_workflow_tests.ts',
	'tests/workflow/run_portability_tests.ts',
	'tests/bibliography/bib-reconciliation.test.ts',
	'tests/bibliography/bib-evidence.test.ts',
	'tests/shared/run_math_converter_tests.ts',
	'tests/generator/strict_sto_test.ts',
	'tests/parser/formula_layout.test.ts',
	'tests/workflow/run_word_acceptance_launcher_tests.ts',
	'tests/workflow/run_referat_statistics_tests.ts',
	'tests/workflow/word_acceptance_figures_test.ts',
]);

interface TestResult {
	index: number;
	args: string[];
	status: number;
	durationMs: number;
	stdout: string;
	stderr: string;
	error?: Error;
}

function resolveConcurrency(): number {
	const raw = process.env.STO_TEST_CONCURRENCY;
	if (raw !== undefined && raw.trim() !== '') {
		const parsed = Number(raw);
		if (!Number.isInteger(parsed) || parsed < 1) {
			throw new Error(
				`STO_TEST_CONCURRENCY must be a positive integer, got "${raw}".`,
			);
		}
		return parsed;
	}
	return Math.min(4, Math.max(1, os.cpus().length));
}

function runTest(index: number, args: string[]): Promise<TestResult> {
	return new Promise(resolve => {
		const startedAt = performance.now();
		const stdoutChunks: Buffer[] = [];
		const stderrChunks: Buffer[] = [];
		const child = spawn(process.execPath, [...tsxNodeArgs, ...args], {
			cwd: process.cwd(),
			stdio: ['ignore', 'pipe', 'pipe'],
			shell: false,
		});
		child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
		child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));
		let settled = false;
		const finish = (status: number, error?: Error) => {
			if (settled) return;
			settled = true;
			resolve({
				index,
				args,
				status,
				durationMs: performance.now() - startedAt,
				stdout: Buffer.concat(stdoutChunks).toString('utf8'),
				stderr: Buffer.concat(stderrChunks).toString('utf8'),
				error,
			});
		};
		child.on('error', error => finish(1, error));
		child.on('close', code => finish(code ?? 1));
	});
}

async function main(): Promise<void> {
	const concurrency = resolveConcurrency();
	const startedAt = performance.now();
	const orderedIndices = tests
		.map((_, index) => index)
		.sort((left, right) => {
			const leftPriority = PRIORITY_TESTS.has(tests[left][0]) ? 0 : 1;
			const rightPriority = PRIORITY_TESTS.has(tests[right][0]) ? 0 : 1;
			return leftPriority - rightPriority || left - right;
		});

	console.log(
		`Running ${tests.length} test files (concurrency=${concurrency}).`,
	);
	const results = new Array<TestResult>(tests.length);
	let cursor = 0;

	async function worker(): Promise<void> {
		while (cursor < orderedIndices.length) {
			const index = orderedIndices[cursor++];
			const args = tests[index];
			const result = await runTest(index, args);
			results[index] = result;
			const label = `${result.status === 0 ? 'PASS' : 'FAIL'} (${(result.durationMs / 1000).toFixed(2)}s) ${args.join(' ')}`;
			const lines = [`\n> ${label}`];
			if (result.stdout.trim()) lines.push(result.stdout.trimEnd());
			if (result.stderr.trim()) lines.push(result.stderr.trimEnd());
			if (result.error)
				lines.push(result.error.stack ?? result.error.message);
			process.stdout.write(`${lines.join('\n')}\n`);
		}
	}

	await Promise.all(
		Array.from({ length: Math.min(concurrency, tests.length) }, () =>
			worker(),
		),
	);

	const failed = results.filter(result => result.status !== 0);
	const totalSeconds = ((performance.now() - startedAt) / 1000).toFixed(2);
	if (failed.length > 0) {
		console.error(
			`\n${failed.length} of ${tests.length} test files failed (${totalSeconds}s):`,
		);
		for (const result of failed) {
			console.error(
				`  - ${result.args.join(' ')} (exit ${result.status})`,
			);
		}
		process.exitCode = 1;
		return;
	}

	console.log(
		`\nAll tests passed (${tests.length} files in ${totalSeconds}s, concurrency=${concurrency}).`,
	);
}

main().catch(error => {
	console.error(error);
	process.exitCode = 1;
});
