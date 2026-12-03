import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Document, Packer } from 'docx';
import { JSDOM } from 'jsdom';

import { parseMarkdownToDocx } from '@/features/markdown-parser';
import { STO_NUMBERING, STO_STYLES } from '@/shared/config';
import {
	parseTableFontSizeDirective,
	readDocxEntry,
	resolveTableFontSizes,
} from '@/shared/lib/docx';
import { mathJaxReady } from '@/shared/lib/math';
import { validateMarkdownTables } from '@/shared/lib/source-preflight/table-figure-checker';
import type { SourcePreflightIssue } from '@/shared/lib/source-preflight/types';
import { validateTableLayout } from '@/shared/lib/sto-validator/table-layout';

function checkTable(file: string, content: string): SourcePreflightIssue[] {
	const issues: SourcePreflightIssue[] = [];
	validateMarkdownTables(file, content, issues);
	return issues;
}

async function run(): Promise<void> {
	// 1. Font-size directive parser positive & negative controls
	const uniform = parseTableFontSizeDirective('<!-- font-size: 12 -->');
	assert.equal(uniform?.mode, 'valid');
	assert.equal(uniform?.headerPt, 12);
	assert.equal(uniform?.bodyPt, 12);
	assert.equal(uniform?.headerHalfPoints, 24);
	assert.equal(uniform?.bodyHalfPoints, 24);

	const headerOnly = parseTableFontSizeDirective(
		'<!-- font-size: header=12 -->',
	);
	assert.equal(headerOnly?.mode, 'valid');
	assert.equal(headerOnly?.headerPt, 12);
	assert.equal(headerOnly?.bodyPt, undefined);
	assert.deepEqual(resolveTableFontSizes(headerOnly), {
		headerPt: 12,
		bodyPt: 14,
		headerHalfPoints: 24,
		bodyHalfPoints: undefined,
	});

	const splitSizes = parseTableFontSizeDirective(
		'<!-- font-size: body=12, header=11.5 -->',
	);
	assert.equal(splitSizes?.mode, 'valid');
	assert.equal(splitSizes?.headerPt, 11.5);
	assert.equal(splitSizes?.bodyPt, 12);
	assert.equal(splitSizes?.headerHalfPoints, 23);
	assert.equal(splitSizes?.bodyHalfPoints, 24);

	// Negative controls: out-of-range, non-half-point, empty
	assert.equal(
		parseTableFontSizeDirective('<!-- font-size: 9 -->')?.mode,
		'invalid',
	);
	assert.equal(
		parseTableFontSizeDirective('<!-- font-size: 15 -->')?.mode,
		'invalid',
	);
	assert.equal(
		parseTableFontSizeDirective('<!-- font-size: 12.3 -->')?.mode,
		'invalid',
	);
	assert.equal(
		parseTableFontSizeDirective('<!-- font-size: -->')?.mode,
		'invalid',
	);

	// 2. Preflight overflow & header formula wrap detection (negative vs positive control)
	const narrowBadTable = `Результаты приведены в таблице 1.

Таблица 1 – Время работы

<!-- widths: 16, 12, 12, 20, 20, 20 -->
<!-- merge: cols=1,2 -->
| Показатель | $\\stoabbr{GridDim}$ | $\\stoabbr{BlockDim}$ | $N = 6\\ 000\\ 000$ | $N = 4\\ 000\\ 000$ | $N = 1\\ 000\\ 000$ |
| :--- | :---: | :---: | :---: | :---: | :---: |
| $t_{\\stoabbr{s}}$, мкс | << | << | 33 583,152 | 21 052,583 | 5 796,702 |
| $t_{\\stoabbr{cu}}$, мкс | 16 | 512 | 2 434,355 | 1 183,594 | 199,168 |
| $t_{\\stoabbr{cu}}$, мкс | 16 | 1024 | 1 570,053 | 1 268,531 | 186,982 |
`;
	const badIssues = checkTable('10_results.md', narrowBadTable);
	assert.ok(
		badIssues.some(
			i =>
				i.code === 'table-header-word-overflow' &&
				i.message.includes('Показатель'),
		),
		'should warn when "Показатель" overflows 16% at 14 pt',
	);
	assert.ok(
		badIssues.some(
			i =>
				i.code === 'table-header-word-overflow' &&
				i.message.includes('BlockDim'),
		),
		'should warn when "BlockDim" overflows 12% at 14 pt',
	);
	assert.ok(
		badIssues.some(
			i =>
				i.code === 'table-header-formula-wrap' &&
				i.message.includes('$N = 6\\ 000\\ 000$'),
		),
		'should warn when "$N = 6\\ 000\\ 000$" exceeds 20% at 14 pt',
	);

	// Reducing header font size to 12 pt + 15/12/13/20/20/20 must clear all overflow warnings
	const fittedTable = narrowBadTable.replace(
		'<!-- widths: 16, 12, 12, 20, 20, 20 -->',
		'<!-- widths: 15, 12, 13, 20, 20, 20 -->\n<!-- font-size: header=12 -->',
	);
	const fittedIssues = checkTable('10_results.md', fittedTable);
	assert.equal(
		fittedIssues.filter(
			i =>
				i.code === 'table-header-word-overflow' ||
				i.code === 'table-header-formula-wrap' ||
				i.code === 'table-cell-word-overflow',
		).length,
		0,
		`expected 0 overflow warnings with 12 pt header, got: ${JSON.stringify(fittedIssues)}`,
	);

	// Invalid directive must produce blocking error; compact < 12 pt must emit non-blocking hint
	const invalidFontIssues = checkTable(
		'10_bad_font.md',
		narrowBadTable.replace(
			'<!-- widths: 16, 12, 12, 20, 20, 20 -->',
			'<!-- font-size: 8 -->',
		),
	);
	assert.ok(
		invalidFontIssues.some(
			i => i.code === 'table-font-size-invalid' && i.severity === 'error',
		),
		'out-of-range font size must be a blocking error',
	);

	const compactHintIssues = checkTable(
		'10_compact.md',
		fittedTable.replace(
			'<!-- font-size: header=12 -->',
			'<!-- font-size: header=11 -->',
		),
	);
	assert.ok(
		compactHintIssues.some(
			i => i.code === 'table-font-size-compact' && i.severity === 'hint',
		),
		'compact < 12 pt table font size should emit a non-blocking hint',
	);

	// 3. End-to-end DOCX OOXML verification: text runs AND OMML math runs get w:sz="24" in header only
	await mathJaxReady();
	const elements = await parseMarkdownToDocx(fittedTable);
	const doc = new Document({
		numbering: STO_NUMBERING,
		styles: STO_STYLES,
		sections: [{ children: elements }],
	});
	const buf = await Packer.toBuffer(doc);
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sto-table-font-'));
	const docxPath = path.join(tmpDir, 'table-font.docx');
	let documentXml: string;
	try {
		fs.writeFileSync(docxPath, buf);
		documentXml = readDocxEntry(docxPath, 'word/document.xml');
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}

	const dom = new JSDOM(documentXml, { contentType: 'text/xml' });
	const wordNs =
		'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
	const mathNs = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
	const tables = dom.window.document.getElementsByTagNameNS(wordNs, 'tbl');
	assert.equal(tables.length, 1);
	const rows = [...tables[0].children].filter(
		el => el.namespaceURI === wordNs && el.localName === 'tr',
	);
	assert.equal(rows.length, 4);

	// Header row: plain text run ("Показатель") and OMML math runs ("BlockDim", "N = 6 000 000") must carry w:sz="24".
	const headerSz = [...rows[0].getElementsByTagNameNS(wordNs, 'sz')].map(el =>
		el.getAttributeNS(wordNs, 'val'),
	);
	assert.ok(
		headerSz.length >= 4 && headerSz.every(v => v === '24'),
		`expected header runs (text + math) to use w:sz="24", got ${JSON.stringify(headerSz)}`,
	);
	const headerMathRuns = [...rows[0].getElementsByTagNameNS(mathNs, 'r')];
	assert.ok(headerMathRuns.length >= 3, 'expected OMML math runs in header');
	for (const mRun of headerMathRuns) {
		const sz = mRun.getElementsByTagNameNS(wordNs, 'sz')[0];
		assert.equal(
			sz?.getAttributeNS(wordNs, 'val'),
			'24',
			'each header OMML run must carry w:sz="24"',
		);
	}

	// Body rows: must NOT have direct w:sz="24" when only header=12 was requested.
	const bodySz = [...rows[1].getElementsByTagNameNS(wordNs, 'sz')];
	assert.equal(
		bodySz.length,
		0,
		'body rows should inherit default 14 pt when only header=12 is set',
	);

	const layoutChecks = validateTableLayout(documentXml);
	assert.ok(
		layoutChecks.every(check => check.passed),
		`validateTableLayout failed: ${JSON.stringify(layoutChecks)}`,
	);

	console.log('Table font-size and overflow detection tests passed.');
}

run().catch(error => {
	console.error(error);
	process.exit(1);
});
