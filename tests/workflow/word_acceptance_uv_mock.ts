import assert from 'node:assert/strict';
import fs from 'node:fs';

interface FakeSpawnResult {
	pid: number;
	output: never[];
	stdout: string;
	stderr: string;
	status: number;
	signal: null;
}

interface UvMockContext {
	args: string[];
	input: string;
	largeDocument?: boolean;
	sourceDrivenRenderer?: boolean;
	result: FakeSpawnResult;
}

export function handleFakeUvSpawn({
	args,
	input,
	largeDocument,
	sourceDrivenRenderer,
	result,
}: UvMockContext): FakeSpawnResult {
	if (args.some(arg => arg.endsWith('check_table_pdf.py'))) {
		const output = args[args.indexOf('--output') + 1];
		fs.writeFileSync(
			output,
			JSON.stringify({
				status: 'passed',
				tablesChecked: 1,
				cellsChecked: 4,
				errors: [],
				warnings: [],
			}),
		);
		return {
			...result,
			stdout: 'PDF table layout verified: 1 table(s), 4 cell(s), 0 issues.',
		};
	}
	if (args[1] === '--with') {
		const output = args[args.indexOf('--output') + 1];
		const receipt = args[args.indexOf('--receipt') + 1];
		fs.writeFileSync(output, '%PDF-fake-original-images');
		fs.writeFileSync(
			receipt,
			JSON.stringify({
				pdf_sha256: 'fake-hash',
				status: 'originalPixelsVerified',
			}),
		);
		return {
			...result,
			stdout: 'PDF original pixels verified: fixture',
		};
	}
	assert.deepEqual(args.slice(0, 4), [
		'run',
		'python',
		'-m',
		'scripts.sto_post_build.acceptance_statistics',
	]);
	if (!sourceDrivenRenderer) assert.equal(args[4], input);
	return {
		...result,
		stdout: JSON.stringify({
			figures: 1,
			tables: largeDocument ? 14 : 1,
			sources: 1,
			appendices: 0,
			replacements: {
				'{{FIGURES}}': '1 рисунок',
				'{{TABLES}}': '1 таблица',
				'{{SOURCES}}': '1 источник',
				'{{APPENDICES}}': '0 приложений',
			},
		}),
	};
}
