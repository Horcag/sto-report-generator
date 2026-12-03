import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import type { WordAcceptancePlan } from './word-acceptance';

export interface PdfTableLayoutIssue {
	code: string;
	severity: 'error' | 'warning';
	page: number;
	table: number;
	row: number;
	column: number;
	snippet: string;
	message: string;
}

export interface PdfTableLayoutReport {
	status: 'passed' | 'warning' | 'failed';
	tablesChecked: number;
	cellsChecked: number;
	errors: PdfTableLayoutIssue[];
	warnings: PdfTableLayoutIssue[];
}

/**
 * Verifies rendered table cells in the Word-exported PDF for horizontal border
 * clipping, mid-word letter breaks, and split header formulas.
 */
export function verifyWordPdfTableLayout(
	plan: WordAcceptancePlan,
	manifest: Record<string, unknown>,
): PdfTableLayoutReport {
	const temporaryDirectory = path.dirname(plan.requestJsonPath);
	const receiptPath = path.join(temporaryDirectory, 'pdf-table-layout.json');
	const result = spawnSync(
		'uv',
		[
			'run',
			'--with',
			'pymupdf==2.0',
			'python',
			path.resolve(__dirname, '../../scripts/quality/check_table_pdf.py'),
			plan.localPdf,
			'--docx',
			plan.localAcceptedDocx,
			'--output',
			receiptPath,
		],
		{
			cwd: path.resolve(__dirname, '../..'),
			encoding: 'utf8',
			timeout: 120_000,
			shell: false,
		},
	);

	if (result.error || !fs.existsSync(receiptPath)) {
		throw new Error(
			`PDF table layout inspection failed: ${result.error?.message ?? ''}\n${result.stderr}\n${result.stdout}`,
		);
	}

	const report = JSON.parse(
		fs.readFileSync(receiptPath, 'utf8'),
	) as PdfTableLayoutReport;
	manifest.pdfTableLayout = report;

	if (result.stdout.trim()) console.log(result.stdout.trim());
	if (result.stderr.trim()) console.error(result.stderr.trim());

	if (report.errors.length > 0 || result.status !== 0) {
		const message = `Word acceptance detected rendered PDF table layout defects:\n${report.errors.map(err => `[${err.code}] ${err.message}`).join('\n')}`;
		manifest.status = 'failed';
		manifest.failure = { stage: 'pdfTableLayout', message };
		fs.writeFileSync(
			plan.localManifest,
			`${JSON.stringify(manifest, null, 2)}\n`,
			'utf8',
		);
		throw new Error(message);
	}
	return report;
}
