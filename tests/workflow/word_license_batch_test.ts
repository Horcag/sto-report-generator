import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { hasExecutable, toPowerShellPath } from './word_acceptance_hash_test';

function psLiteral(value: string): string {
	return `'${value.replaceAll("'", "''")}'`;
}

export function testPowerShellLicenseStatusParsing(): void {
	const executable = 'powershell.exe';
	if (!hasExecutable(executable)) return;
	const temporaryDirectory = mkdtempSync(
		path.join(os.tmpdir(), 'sto-word-license-test-'),
	);
	const scriptWin = toPowerShellPath(
		path.resolve('scripts', 'check_word_license.ps1'),
	);
	const legacyVNextStatus = `
========== Mode per ProductReleaseId ==========
o365proplusretail = Legacy
========== vNext licenses found ==========
No licenses found.
`;
	const cases: Array<{
		name: string;
		status: string;
		vnextStatus?: string;
		expectOk: boolean;
		pattern: RegExp;
	}> = [
		{
			name: 'licensed',
			status: `
---------------------------------------
LICENSE NAME: Office 16, Office16O365ProPlusR_Subscription1 edition
LICENSE STATUS:  ---NOTIFICATIONS---
ERROR CODE: 0xC004F009
---------------------------------------
LICENSE NAME: Office 16, Office16O365ProPlusR_Subscription2 edition
LICENSE STATUS:  ---LICENSED---
`,
			vnextStatus: legacyVNextStatus,
			expectOk: true,
			pattern: /LICENSED/,
		},
		{
			name: 'unlicensed',
			status: `
LICENSE NAME: Office 16, Office16O365ProPlusR_Subscription2 edition
LICENSE STATUS:  ---NOTIFICATIONS---
ERROR CODE: 0xC004F009
`,
			vnextStatus: legacyVNextStatus,
			expectOk: false,
			pattern:
				/activated legacy Office license.*NOTIFICATIONS.*0xC004F009/s,
		},
		{
			name: 'vnext-licensed',
			status: `LICENSE NAME: Office 16, Office16O365ProPlusR_Subscription2 edition
LICENSE STATUS:  ---NOTIFICATIONS---
ERROR CODE: 0xC004F009`,
			vnextStatus: `o365proplusretail = vNext
{
    "Version": "1.0",
    "Type": "User",
    "Product": "O365ProPlusRetail",
    "LicenseState": "Licensed"
}`,
			expectOk: true,
			pattern: /LICENSED \(vNext\/device\)/,
		},
		{
			name: 'vnext-unlicensed',
			status: `LICENSE NAME: Office 16, Office16O365ProPlusR_Subscription2 edition
LICENSE STATUS:  ---LICENSED---`,
			vnextStatus: `o365proplusretail = vNext
{
    "Version": "1.0",
    "Type": "User",
    "Product": "O365ProPlusRetail",
    "LicenseState": "RFM"
}`,
			expectOk: false,
			pattern: /Current vNext status: RFM/,
		},
		{
			name: 'stale-vnext',
			status: `LICENSE NAME: Office 16, Office16O365ProPlusR_Subscription2 edition
LICENSE STATUS:  ---NOTIFICATIONS---
ERROR CODE: 0xC004F009`,
			vnextStatus: `o365proplusretail = Legacy
{
    "Version": "1.0",
    "Type": "User",
    "Product": "O365ProPlusRetail",
    "LicenseState": "Licensed"
}`,
			expectOk: false,
			pattern:
				/activated legacy Office license.*NOTIFICATIONS.*0xC004F009/s,
		},
		...[
			'Office 16, Office16O365BusinessR_Subscription1 edition',
			'Office 21, Office21Standard2021VL_KMS_Client edition',
			'Office 21, Office21Word2021VL_KMS_Client edition',
		].map((licenseName, index) => ({
			name: `legacy-edition-${index}`,
			status: `LICENSE NAME: ${licenseName}\nLICENSE STATUS:  ---LICENSED---`,
			vnextStatus: 'office21standard2021volume = Legacy',
			expectOk: true,
			pattern: /./,
		})),
	];
	try {
		const spec = cases.map((item, index) => {
			const statusPath = path.join(
				temporaryDirectory,
				`status-${index}.txt`,
			);
			writeFileSync(statusPath, item.status, 'utf8');
			let vnextWin: string | null = null;
			if (item.vnextStatus !== undefined) {
				const vnextPath = path.join(
					temporaryDirectory,
					`vnext-${index}.txt`,
				);
				writeFileSync(vnextPath, item.vnextStatus, 'utf8');
				vnextWin = toPowerShellPath(vnextPath);
			}
			return {
				name: item.name,
				statusPath: toPowerShellPath(statusPath),
				vnextPath: vnextWin,
			};
		});
		const specPath = path.join(temporaryDirectory, 'cases.json');
		writeFileSync(specPath, JSON.stringify(spec), 'utf8');
		const batchCommand = [
			"$ErrorActionPreference = 'Continue'",
			`$cases = Get-Content -LiteralPath ${psLiteral(toPowerShellPath(specPath))} -Raw | ConvertFrom-Json`,
			'$results = foreach ($c in $cases) {',
			'  $err = $null',
			'  $out = $null',
			'  $code = 0',
			'  try {',
			`    if ($null -ne $c.vnextPath) { $out = (& ${psLiteral(scriptWin)} -StatusTextPath $c.statusPath -VNextStatusTextPath $c.vnextPath *>&1 | Out-String) }`,
			`    else { $out = (& ${psLiteral(scriptWin)} -StatusTextPath $c.statusPath *>&1 | Out-String) }`,
			'    if ($null -ne $LASTEXITCODE -and $LASTEXITCODE -ne 0) { $code = [int]$LASTEXITCODE }',
			'  } catch {',
			'    $code = 1',
			'    $err = $_.Exception.Message',
			'  }',
			'  [pscustomobject]@{ name = $c.name; code = $code; stdout = [string]$out; stderr = [string]$err }',
			'}',
			'Write-Output ($results | ConvertTo-Json -Compress -Depth 4)',
		].join('\n');
		const encoded = Buffer.from(batchCommand, 'utf16le').toString('base64');
		const result = spawnSync(
			executable,
			[
				'-NoProfile',
				'-NonInteractive',
				'-ExecutionPolicy',
				'Bypass',
				'-EncodedCommand',
				encoded,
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
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const parsed = JSON.parse(result.stdout.trim()) as Array<{
			name: string;
			code: number;
			stdout: string;
			stderr: string;
		}>;
		assert.equal(parsed.length, cases.length);
		for (let i = 0; i < cases.length; i++) {
			const expected = cases[i];
			const actual = parsed[i];
			assert.equal(actual.name, expected.name);
			if (expected.expectOk) {
				assert.equal(
					actual.code,
					0,
					`${expected.name}: ${actual.stderr || actual.stdout}`,
				);
			} else {
				assert.notEqual(
					actual.code,
					0,
					`${expected.name}: expected failure`,
				);
			}
			assert.match(
				`${actual.stdout}\n${actual.stderr}`,
				expected.pattern,
			);
		}
	} finally {
		rmSync(temporaryDirectory, { recursive: true, force: true });
	}
}
