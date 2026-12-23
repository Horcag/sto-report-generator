import util from 'node:util';

import { runCli } from '@/app/cli';

export interface CliCaptureResult {
	status: number;
	stdout: string;
	stderr: string;
}

export function withoutCoverageEnv(
	env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
	return { ...env, NODE_V8_COVERAGE: '' };
}

export async function runCliInProcess(
	args: string[],
	envOverrides?: NodeJS.ProcessEnv,
): Promise<CliCaptureResult> {
	const stdoutChunks: string[] = [];
	const stderrChunks: string[] = [];
	const origLog = console.log;
	const origWarn = console.warn;
	const origError = console.error;
	const savedEnv = new Map<string, string | undefined>();
	if (envOverrides) {
		for (const [key, value] of Object.entries(envOverrides)) {
			savedEnv.set(key, process.env[key]);
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
	console.log = (...values: unknown[]) => {
		stdoutChunks.push(`${util.format(...values)}\n`);
	};
	console.warn = (...values: unknown[]) => {
		stderrChunks.push(`${util.format(...values)}\n`);
	};
	console.error = (...values: unknown[]) => {
		stderrChunks.push(`${util.format(...values)}\n`);
	};
	let status: number;
	try {
		status = await runCli(args);
	} catch (error) {
		status = 1;
		stderrChunks.push(
			`${error instanceof Error ? error.message : String(error)}\n`,
		);
	} finally {
		console.log = origLog;
		console.warn = origWarn;
		console.error = origError;
		for (const [key, value] of savedEnv.entries()) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
	return {
		status,
		stdout: stdoutChunks.join(''),
		stderr: stderrChunks.join(''),
	};
}
