import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, constants, readFileSync } from 'node:fs';
import path from 'node:path';

export function hasExecutable(name: string): boolean {
	const extensions =
		process.platform === 'win32'
			? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM')
					.split(';')
					.filter(Boolean)
			: [''];
	const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
	for (const dir of dirs) {
		for (const ext of extensions) {
			const candidate = path.join(
				dir,
				ext && !name.toLowerCase().endsWith(ext.toLowerCase())
					? `${name}${ext}`
					: name,
			);
			try {
				accessSync(candidate, constants.X_OK);
				return true;
			} catch {
				// Continue searching PATH.
			}
		}
	}
	return false;
}

export function toPowerShellPath(absolutePath: string): string {
	if (process.platform === 'win32') return absolutePath;
	const conversion = spawnSync('wslpath', ['-w', absolutePath], {
		encoding: 'utf8',
	});
	assert.equal(conversion.status, 0, conversion.stderr);
	return conversion.stdout.trim();
}

function psLiteral(value: string): string {
	return `'${value.replaceAll("'", "''")}'`;
}

export function testPowerShellHashFallback(): void {
	const executable = 'powershell.exe';
	if (!hasExecutable(executable)) return;
	const fixturePath = path.resolve('package.json');
	const scriptPath = path.resolve('scripts', 'word_acceptance.ps1');
	const exportTestPath = path.resolve(
		'tests/workflow/word_pdf_export_test.ps1',
	);
	const expected = createHash('sha256')
		.update(readFileSync(fixturePath))
		.digest('hex');
	const scriptWin = toPowerShellPath(scriptPath);
	const fixtureWin = toPowerShellPath(fixturePath);
	const exportTestWin = toPowerShellPath(exportTestPath);
	const command = [
		"$ErrorActionPreference = 'Stop'",
		`$h1 = (& ${psLiteral(scriptWin)} -HashOnlyPath ${psLiteral(fixtureWin)} | Out-String).Trim()`,
		`$h2 = (& ${psLiteral(scriptWin)} -HashOnlyPath ${psLiteral(fixtureWin)} -ForceHashFallback | Out-String).Trim()`,
		`$e = (& ${psLiteral(exportTestWin)} | Out-String).Trim()`,
		'Write-Output ([pscustomobject]@{ h1 = $h1; h2 = $h2; export = $e } | ConvertTo-Json -Compress)',
	].join('; ');
	const result = spawnSync(
		executable,
		[
			'-NoProfile',
			'-NonInteractive',
			'-ExecutionPolicy',
			'Bypass',
			'-Command',
			command,
		],
		{ encoding: 'utf8', timeout: 60_000 },
	);
	if (
		result.error &&
		(result.error as NodeJS.ErrnoException).code === 'ENOENT'
	) {
		return;
	}
	assert.equal(result.error, undefined);
	assert.equal(
		result.status,
		0,
		result.stderr || result.stdout || 'PowerShell hash/export batch failed',
	);
	const parsed = JSON.parse(result.stdout.trim()) as {
		h1: string;
		h2: string;
		export: string;
	};
	assert.equal(parsed.h1, expected);
	assert.equal(parsed.h2, expected);
	assert.match(parsed.export, /Typed PDF dispatch test passed/);
}
