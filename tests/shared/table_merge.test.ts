import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Document, Packer } from 'docx';
import { JSDOM } from 'jsdom';

import { parseMarkdownToDocx } from '@/features/markdown-parser';
import { STO_NUMBERING, STO_STYLES } from '@/shared/config';
import {
	detectTableMergeCandidates,
	parseTableMergeDirective,
	readDocxEntry,
	resolveTableMergeGrid,
} from '@/shared/lib/docx';
import { validateMarkdownTables } from '@/shared/lib/source-preflight/table-figure-checker';
import type { SourcePreflightIssue } from '@/shared/lib/source-preflight/types';
import { validateTableLayout } from '@/shared/lib/sto-validator/table-layout';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function runDirectiveAndGridTests(): void {
	assert.deepEqual(parseTableMergeDirective('<!-- merge: cols=2, 1 -->'), {
		mode: 'cols',
		columns: [1, 2],
		raw: '<!-- merge: cols=2, 1 -->',
	});
	assert.deepEqual(parseTableMergeDirective('<!-- merge: off -->'), {
		mode: 'off',
		columns: [],
		raw: '<!-- merge: off -->',
	});
	assert.equal(
		parseTableMergeDirective('<!-- merge: bogus -->')?.mode,
		'invalid',
	);

	// Hierarchical grouping: column 2 merges only within same column 1 group.
	const hierarchical = resolveTableMergeGrid(
		['Платформа', 'GridDim', 'BlockDim', 'Значение'],
		[
			['ПК', '16', '512', '1,0'],
			['ПК', '16', '1024', '2,0'],
			['Кластер', '16', '512', '3,0'],
			['Кластер', '16', '1024', '4,0'],
		],
		parseTableMergeDirective('<!-- merge: cols=1,2 -->'),
	);
	assert.equal(hierarchical.errors.length, 0);
	assert.equal(hierarchical.body[0][0].vMerge, 'restart');
	assert.equal(hierarchical.body[1][0].vMerge, 'continue');
	assert.equal(hierarchical.body[2][0].vMerge, 'restart');
	assert.equal(hierarchical.body[0][1].vMerge, 'restart');
	assert.equal(hierarchical.body[1][1].vMerge, 'continue');
	// Row 2 starts a new group in col 1, so col 2 must restart rather than merge across groups!
	assert.equal(hierarchical.body[2][1].vMerge, 'restart');
	assert.equal(hierarchical.body[3][1].vMerge, 'continue');

	// Explicit << and ^^ with horizontal stub spans and negative controls.
	const mixed = resolveTableMergeGrid(
		['Показатель', 'GridDim', 'BlockDim', 'N'],
		[
			['t_s', '<<', '<<', '10'],
			['t_cu', '16', '512', '2'],
			['^^', '^^', '1024', '1'],
		],
	);
	assert.equal(mixed.errors.length, 0);
	assert.equal(mixed.body[0][0].colSpan, 3);
	assert.equal(mixed.body[0][1].coveredByLeft, true);
	assert.equal(mixed.body[0][2].coveredByLeft, true);
	assert.equal(mixed.body[1][0].vMerge, 'restart');
	assert.equal(mixed.body[2][0].vMerge, 'continue');
	assert.equal(mixed.body[1][1].vMerge, 'restart');
	assert.equal(mixed.body[2][1].vMerge, 'continue');

	// Negative controls: orphan markers and incompatible vertical span widths.
	const bad = resolveTableMergeGrid(
		['A', 'B', 'C'],
		[
			['<<', '^^', '1'],
			['x', '<<', '2'],
			['^^', 'y', '3'],
		],
	);
	const codes = bad.errors.map(e => e.code);
	assert.ok(codes.includes('table-merge-orphan-hmerge'));
	assert.ok(codes.includes('table-merge-orphan-vmerge'));
	assert.ok(codes.includes('table-merge-span-mismatch'));
}

function runCandidateAndPreflightTests(): void {
	const candidateCols = detectTableMergeCandidates(
		['GridDim', 'BlockDim', 'N1'],
		[
			['16', '512', '10'],
			['16', '1024', '11'],
			['32', '512', '12'],
			['32', '1024', '13'],
		],
	);
	assert.equal(candidateCols?.kind, 'repeated-columns');
	assert.deepEqual(candidateCols?.columns, [1]);

	const candidateComposite = detectTableMergeCandidates(
		['Сетка', 'N1', 'N2'],
		[
			['(16, 512)', '10', '20'],
			['(16, 1024)', '11', '21'],
			['(32, 512)', '12', '22'],
			['(32, 1024)', '13', '23'],
		],
	);
	assert.equal(candidateComposite?.kind, 'composite-stub');

	// Preflight emits non-blocking hint by default, and silences it with <!-- merge: off -->.
	const mdWithRepeats = [
		'Таблица 1 – Тест',
		'',
		'| GridDim | BlockDim | Время |',
		'| :---: | :---: | :---: |',
		'| 16 | 512 | 1,0 |',
		'| 16 | 1024 | 2,0 |',
		'| 32 | 512 | 3,0 |',
		'| 32 | 1024 | 4,0 |',
	].join('\n');
	const issuesDefault: SourcePreflightIssue[] = [];
	validateMarkdownTables('30_results.md', mdWithRepeats, issuesDefault);
	assert.ok(
		issuesDefault.some(
			i => i.code === 'table-merge-candidate' && i.severity === 'hint',
		),
	);
	assert.equal(
		issuesDefault.filter(i => i.severity !== 'hint').length,
		0,
		'Candidate hint must not emit warnings or errors.',
	);

	const issuesSilenced: SourcePreflightIssue[] = [];
	validateMarkdownTables(
		'30_results.md',
		`<!-- merge: off -->\n${mdWithRepeats}`,
		issuesSilenced,
	);
	assert.equal(issuesSilenced.length, 0);

	// Invalid ^^ on first row produces a blocking error.
	const issuesBad: SourcePreflightIssue[] = [];
	validateMarkdownTables(
		'30_results.md',
		[
			'Таблица 1 – Ошибка',
			'',
			'| A | B | C |',
			'| --- | --- | --- |',
			'| ^^ | 1 | 2 |',
		].join('\n'),
		issuesBad,
	);
	assert.ok(
		issuesBad.some(
			i =>
				i.code === 'table-merge-orphan-vmerge' &&
				i.severity === 'error',
		),
	);
}

async function runDocxXmlTests(): Promise<void> {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sto-table-merge-'));
	try {
		const markdown = [
			'Таблица 1 – Сводка',
			'',
			'<!-- widths: 18, 12, 12, 29, 29 -->',
			'<!-- merge: cols=1,2 -->',
			'| Показатель | GridDim | BlockDim | $N = 6\\ 000\\ 000$ | $N = 1\\ 000\\ 000$ |',
			'| :--- | :---: | :---: | :---: | :---: |',
			'| $t_{\\stoabbr{s}}$, мкс | << | << | 33 583,152 | 5 796,702 |',
			'| $t_{\\stoabbr{cu}}$, мкс | 16 | 512 | 2 434,355 | 199,168 |',
			'| $t_{\\stoabbr{cu}}$, мкс | 16 | 1024 | 1 570,053 | 186,982 |',
			'| $t_{\\stoabbr{cu}}$, мкс | 32 | 512 | 2 005,664 | 320,608 |',
			'| $t_{\\stoabbr{cu}}$, мкс | 32 | 1024 | 2 300,723 | 224,210 |',
		].join('\n');

		const children = await parseMarkdownToDocx(
			markdown,
			{},
			{ sourceDir: tmpDir },
		);
		const doc = new Document({
			styles: STO_STYLES,
			numbering: STO_NUMBERING,
			sections: [{ children }],
		});
		const outPath = path.join(tmpDir, 'merged.docx');
		fs.writeFileSync(outPath, await Packer.toBuffer(doc));

		const docXml = readDocxEntry(outPath, 'word/document.xml');
		const stylesXml = readDocxEntry(outPath, 'word/styles.xml');
		const layoutChecks = validateTableLayout(docXml, stylesXml);
		for (const check of layoutChecks) {
			assert.equal(
				check.passed,
				true,
				`DOCX layout check failed: ${check.check}: ${check.error ?? ''}`,
			);
		}

		const dom = new JSDOM(docXml, { contentType: 'text/xml' });
		try {
			const table = dom.window.document.getElementsByTagNameNS(
				W,
				'tbl',
			)[0];
			const rows = [...table.getElementsByTagNameNS(W, 'tr')];
			assert.equal(rows.length, 6);
			// Body row 0 (t_s): 3 cells total (colSpan=3 + 2 data cells)
			const tsCells = [...rows[1].getElementsByTagNameNS(W, 'tc')];
			assert.equal(tsCells.length, 3);
			assert.equal(
				tsCells[0]
					.getElementsByTagNameNS(W, 'gridSpan')[0]
					?.getAttributeNS(W, 'val'),
				'3',
			);
			// Body row 1 (first t_cu): col 0 and col 1 have vMerge="restart" and vAlign="center"
			const firstCuCells = [...rows[2].getElementsByTagNameNS(W, 'tc')];
			assert.equal(firstCuCells.length, 5);
			assert.equal(
				firstCuCells[0]
					.getElementsByTagNameNS(W, 'vMerge')[0]
					?.getAttributeNS(W, 'val'),
				'restart',
			);
			assert.equal(
				firstCuCells[0]
					.getElementsByTagNameNS(W, 'vAlign')[0]
					?.getAttributeNS(W, 'val'),
				'center',
			);
			assert.equal(
				firstCuCells[1]
					.getElementsByTagNameNS(W, 'vMerge')[0]
					?.getAttributeNS(W, 'val'),
				'restart',
			);
			// Body row 2 (second 16): col 0 and col 1 continue with empty text
			const secondCuCells = [...rows[3].getElementsByTagNameNS(W, 'tc')];
			assert.equal(secondCuCells.length, 5);
			assert.equal(
				secondCuCells[0].getElementsByTagNameNS(W, 'vMerge').length,
				1,
			);
			assert.equal(secondCuCells[0].textContent?.trim(), '');
			assert.equal(secondCuCells[1].textContent?.trim(), '');
		} finally {
			dom.window.close();
		}
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
}

async function main(): Promise<void> {
	runDirectiveAndGridTests();
	runCandidateAndPreflightTests();
	await runDocxXmlTests();
	console.log('Table merge tests passed.');
}

main().catch(error => {
	console.error(error);
	process.exitCode = 1;
});
