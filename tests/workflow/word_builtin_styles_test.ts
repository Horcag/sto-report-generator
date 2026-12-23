import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

import { toPowerShellPath } from './word_acceptance_hash_test';

const script = path.resolve('tests/workflow/word_builtin_styles_test.ps1');
const candidates =
	process.platform === 'win32'
		? ['powershell.exe']
		: ['pwsh', 'powershell.exe'];
let ran = false;
for (const executable of candidates) {
	const result = spawnSync(
		executable,
		[
			'-NoProfile',
			'-NonInteractive',
			'-ExecutionPolicy',
			'Bypass',
			'-File',
			executable === 'pwsh' ? script : toPowerShellPath(script),
		],
		{ encoding: 'utf8', timeout: 30_000 },
	);
	if (
		result.error &&
		(result.error as NodeJS.ErrnoException).code === 'ENOENT'
	) {
		continue;
	}
	assert.equal(
		result.status,
		0,
		result.stderr || result.error?.message || result.stdout,
	);
	assert.match(
		result.stdout,
		/32 numeric cases and 11 saved\/custom\/failure cases passed; both functions executed/,
	);
	assert.match(
		result.stdout,
		/8 roles, 8 rejection cases and 2 localized heading lookups passed/,
	);
	assert.match(
		result.stdout,
		/Localized TOC Heading effective bold lookup passed/,
	);
	assert.match(
		result.stdout,
		/Strict Word heading styles: 8 nonbold roles and 8 bold rejection cases passed/,
	);
	console.log(result.stdout.trim());
	ran = true;
	break;
}
if (!ran) {
	console.log('SKIP built-in style AST mocks: PowerShell unavailable.');
}
