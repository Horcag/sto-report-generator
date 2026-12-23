import type { ParsedArgs } from './cli-args';

// Use lazy CommonJS loading so both `tsx` CLI and `bin/sto-report-generator.cjs`
// (which registers `tsx/cjs`) defer heavy imports like `jsdom` and `docx`.
function load<T>(specifier: string): T {
	// eslint-disable-next-line @typescript-eslint/no-require-imports
	return require(specifier) as T;
}

const COMMANDS = new Set([
	'build',
	'new',
	'check',
	'bibliography',
	'generate',
	'audit',
	'preview',
	'accept-word',
	'validate-docx',
	'doctor',
	'figures',
	'help',
]);

function optionStylePreset(args: ParsedArgs) {
	const { optionString } = load<typeof import('./cli-args')>('./cli-args');
	const { isStoStylePreset, STO_STYLE_PRESET_NAMES } =
		load<typeof import('@/shared/config')>('@/shared/config');
	const value = optionString(args, 'style-preset');
	if (args.options.has('style-preset') && value === undefined) {
		throw new Error('--style-preset requires a preset name.');
	}
	if (value === undefined) {
		return undefined;
	}
	if (!isStoStylePreset(value)) {
		throw new Error(
			`Supported style presets: ${STO_STYLE_PRESET_NAMES.join(', ')}.`,
		);
	}
	return value;
}

async function runBuild(args: ParsedArgs): Promise<void> {
	const inputPath = args.positionals[1];
	const outputPath = args.positionals[2] ?? 'test_report.docx';
	if (!inputPath) {
		throw new Error('build command requires an input path.');
	}
	const { buildReport } = load<typeof import('./builder')>('./builder');
	await buildReport(inputPath, outputPath, {
		stylePreset: optionStylePreset(args),
	});
}

function runNew(args: ParsedArgs): void {
	const slug = args.positionals[1];
	if (!slug) {
		throw new Error('new command requires a report slug.');
	}
	const { optionBoolean, optionNumber, optionString } =
		load<typeof import('./cli-args')>('./cli-args');
	const { isReportProfile, REPORT_PROFILE_NAMES } = load<
		typeof import('@/shared/lib/report-config')
	>('@/shared/lib/report-config');
	const profileValue = optionString(args, 'profile');
	if (profileValue !== undefined && !isReportProfile(profileValue)) {
		throw new Error(
			`Supported profiles: ${REPORT_PROFILE_NAMES.join(', ')}.`,
		);
	}
	const { scaffoldReport } =
		load<typeof import('./report-scaffold')>('./report-scaffold');
	const result = scaffoldReport({
		slug,
		dir: optionString(args, 'dir'),
		profile: profileValue,
		title: optionString(args, 'title'),
		reportType: optionString(args, 'type'),
		department: optionString(args, 'department'),
		subdepartment: optionString(args, 'subdepartment'),
		specialtyCode: optionString(args, 'specialty-code'),
		specialtyName: optionString(args, 'specialty-name'),
		profileName: optionString(args, 'profile-name'),
		semester: optionNumber(args, 'semester'),
		year: optionNumber(args, 'year'),
		studentName: optionString(args, 'student'),
		groupNumber: optionString(args, 'group'),
		supervisorName: optionString(args, 'supervisor'),
		hideSignatures: optionBoolean(args, 'hide-signatures'),
		initGit: !args.options.has('no-git'),
	});

	console.log(`Report scaffold created at ${result.targetDir}`);
	console.log(`Files: ${result.files.join(', ')}`);
	console.log(
		`Local git: ${result.gitInitialized ? 'initialized' : 'skipped'}`,
	);
}

function runCheck(args: ParsedArgs): void {
	const reportDir = args.positionals[1];
	if (!reportDir) {
		throw new Error('check command requires a report directory.');
	}
	const { optionBoolean } = load<typeof import('./cli-args')>('./cli-args');
	const { resolveReportConfig } = load<
		typeof import('@/shared/lib/report-config')
	>('@/shared/lib/report-config');
	const { formatSourcePreflightIssue, runSourcePreflight } = load<
		typeof import('@/shared/lib/source-preflight')
	>('@/shared/lib/source-preflight');
	const { config, diagnostics } = resolveReportConfig(reportDir, {
		strict: optionBoolean(args, 'strict'),
		stylePreset: optionStylePreset(args),
	});
	if (diagnostics.some(item => item.severity === 'error')) {
		throw new Error(diagnostics.map(item => item.message).join('\n'));
	}
	const result = runSourcePreflight(reportDir, { config });
	if (!result.passed) {
		throw new Error(
			result.issues.map(formatSourcePreflightIssue).join('\n'),
		);
	}
	const warnings = result.issues.filter(item => item.severity === 'warning');
	for (const warning of warnings) {
		console.warn(formatSourcePreflightIssue(warning));
	}
	const hints = result.issues.filter(item => item.severity === 'hint');
	for (const hint of hints) {
		console.log(formatSourcePreflightIssue(hint));
	}
	console.log(
		warnings.length > 0
			? `Source preflight passed with ${warnings.length} warning(s).`
			: 'Source preflight passed.',
	);
	console.log(
		'Editorial step: review Russian prose with humanizer-ru before final build (docs/report-authoring.md).',
	);
}

async function runGenerate(args: ParsedArgs): Promise<void> {
	const reportDir = args.positionals[1];
	if (!reportDir) {
		throw new Error('generate command requires a report directory.');
	}
	const { optionBoolean, optionNumber, optionString } =
		load<typeof import('./cli-args')>('./cli-args');
	const { isReportRenderer, REPORT_RENDERERS } = load<
		typeof import('@/shared/lib/report-config')
	>('@/shared/lib/report-config');
	const stylePreset = optionStylePreset(args);
	const rendererValue = optionString(args, 'renderer');
	if (rendererValue !== undefined && !isReportRenderer(rendererValue)) {
		throw new Error(`Supported renderers: ${REPORT_RENDERERS.join(', ')}.`);
	}
	const postBuild = optionBoolean(args, 'post-build');
	if (rendererValue && rendererValue !== 'word' && postBuild === true) {
		throw new Error(
			'--post-build is the legacy Word COM renderer path. Use --renderer word for Word/PDF post-build, or omit --post-build for portable/wordcraft.',
		);
	}
	const { generateReport } =
		load<typeof import('./report-workflow')>('./report-workflow');
	const result = await generateReport({
		reportDir,
		outputPath: optionString(args, 'output'),
		stylePreset,
		renderer: rendererValue,
		postBuild,
		validate: optionBoolean(args, 'validate'),
		outputPdf: optionString(args, 'pdf'),
		pdfImageQuality: optionString(args, 'pdf-image-quality'),
		wordTimeoutSeconds: optionNumber(args, 'word-timeout-seconds'),
		wordcraftExecutable: optionString(args, 'wordcraft'),
		wordcraftFontDirectory: optionString(args, 'font-dir'),
		strictFonts: optionBoolean(args, 'strict-fonts'),
	});

	console.log(`Generated ${result.outputDocx}`);
	console.log(`Renderer: ${result.renderer}`);
	console.log(`Post-build: ${result.postBuildRan ? 'ran' : 'skipped'}`);
	if (result.wordcraft) {
		load<typeof import('./cli-preview')>(
			'./cli-preview',
		).printWordcraftResult(result.wordcraft);
	}
	if (result.word) {
		console.log(`Word acceptance: ${result.word.manifest}`);
		if (result.word.pdf) console.log(`PDF: ${result.word.pdf}`);
	}
	if (result.renderer === 'portable') {
		console.log('PDF pagination: not authoritative in portable renderer.');
	}
	if (result.validation) {
		console.log('DOCX validation passed.');
	}
	console.log(
		'Editorial step: review Russian prose with humanizer-ru before submission (docs/report-authoring.md).',
	);
}

async function runAudit(args: ParsedArgs): Promise<void> {
	const reportDir = args.positionals[1];
	if (!reportDir) {
		throw new Error('audit command requires a report directory.');
	}
	const { optionBoolean, optionNumber, optionString } =
		load<typeof import('./cli-args')>('./cli-args');
	const { isReportRenderer, REPORT_RENDERERS } = load<
		typeof import('@/shared/lib/report-config')
	>('@/shared/lib/report-config');
	const { formatSourcePreflightIssue } = load<
		typeof import('@/shared/lib/source-preflight')
	>('@/shared/lib/source-preflight');
	const stylePreset = optionStylePreset(args);
	const rendererValue = optionString(args, 'renderer');
	if (rendererValue !== undefined && !isReportRenderer(rendererValue)) {
		throw new Error(`Supported renderers: ${REPORT_RENDERERS.join(', ')}.`);
	}
	const { generateReport } =
		load<typeof import('./report-workflow')>('./report-workflow');
	const result = await generateReport({
		reportDir,
		outputPath: optionString(args, 'output'),
		stylePreset,
		renderer: rendererValue,
		validate: true,
		outputPdf: optionString(args, 'pdf'),
		pdfImageQuality: optionString(args, 'pdf-image-quality'),
		wordTimeoutSeconds: optionNumber(args, 'word-timeout-seconds'),
		wordcraftExecutable: optionString(args, 'wordcraft'),
		wordcraftFontDirectory: optionString(args, 'font-dir'),
		strictFonts: optionBoolean(args, 'strict-fonts'),
	});
	const warnings = result.preflight.issues.filter(
		item => item.severity === 'warning',
	);
	for (const warning of warnings) {
		console.warn(formatSourcePreflightIssue(warning));
	}
	console.log(`Audit generated ${result.outputDocx}`);
	console.log(
		warnings.length > 0
			? `Source preflight passed with ${warnings.length} warning(s).`
			: 'Source preflight passed.',
	);
	console.log(`Renderer: ${result.renderer}`);
	console.log(`Post-build: ${result.postBuildRan ? 'ran' : 'skipped'}`);
	if (result.wordcraft) {
		load<typeof import('./cli-preview')>(
			'./cli-preview',
		).printWordcraftResult(result.wordcraft);
	}
	if (result.word) {
		console.log(`Word acceptance: ${result.word.manifest}`);
		if (result.word.pdf) console.log(`PDF: ${result.word.pdf}`);
	}
	console.log('DOCX validation passed.');
}

function runAcceptWord(args: ParsedArgs): void {
	const inputDocx = args.positionals[1];
	if (!inputDocx) {
		throw new Error('accept-word command requires an input DOCX path.');
	}
	const { optionBoolean, optionString } =
		load<typeof import('./cli-args')>('./cli-args');
	const { runWordAcceptance } =
		load<typeof import('./word-acceptance')>('./word-acceptance');
	runWordAcceptance({
		inputDocx,
		acceptedDocx: optionString(args, 'accepted-docx'),
		pdf: optionString(args, 'pdf'),
		pdfImageQuality: args.options.has('pdf-image-quality')
			? (optionString(args, 'pdf-image-quality') ?? '')
			: undefined,
		manifest: optionString(args, 'manifest'),
		backgroundOnly: optionBoolean(args, 'background-only'),
		stylePreset: optionStylePreset(args),
	});
}

function runValidateDocx(args: ParsedArgs): number {
	const docxPath = args.positionals[1];
	const unpackDir =
		args.positionals[2] ?? '.agent-work/validate-docx-unpacked';
	if (!docxPath) {
		throw new Error('validate-docx command requires a DOCX path.');
	}
	const { validateDocxFile } =
		load<typeof import('./report-workflow')>('./report-workflow');
	const results = validateDocxFile(docxPath, unpackDir);
	console.table(results);
	return results.every(result => result.passed) ? 0 : 1;
}

export async function runCli(argv: string[]): Promise<number> {
	const previousExitCode = process.exitCode;
	process.exitCode = undefined;
	try {
		const { optionBoolean, optionString, parseArgs } =
			load<typeof import('./cli-args')>('./cli-args');
		const args = parseArgs(argv);
		const commandOrInput = args.positionals[0];
		if (
			!commandOrInput ||
			commandOrInput === 'help' ||
			args.options.has('help')
		) {
			load<typeof import('./cli-help')>('./cli-help').printHelp();
			return 0;
		}

		if (!COMMANDS.has(commandOrInput)) {
			const { buildReport } =
				load<typeof import('./builder')>('./builder');
			await buildReport(
				commandOrInput,
				args.positionals[1] ?? 'test_report.docx',
				{ stylePreset: optionStylePreset(args) },
			);
			return typeof process.exitCode === 'number' ? process.exitCode : 0;
		}

		switch (commandOrInput) {
			case 'build':
				await runBuild(args);
				break;
			case 'new':
				runNew(args);
				break;
			case 'check':
				runCheck(args);
				break;
			case 'bibliography':
				await load<typeof import('./bibliography-command')>(
					'./bibliography-command',
				).runBibliographyCommand(args);
				break;
			case 'generate':
				await runGenerate(args);
				break;
			case 'audit':
				await runAudit(args);
				break;
			case 'accept-word':
				runAcceptWord(args);
				break;
			case 'preview':
				load<typeof import('./cli-preview')>(
					'./cli-preview',
				).runPreview({
					inputDocx: args.positionals[1],
					renderer: optionString(args, 'renderer'),
					pdf: optionString(args, 'pdf'),
					soffice: optionString(args, 'soffice'),
					wordcraft: optionString(args, 'wordcraft'),
					fontDirectory: optionString(args, 'font-dir'),
					strictFonts: optionBoolean(args, 'strict-fonts'),
				});
				break;
			case 'validate-docx':
				return runValidateDocx(args);
			case 'doctor':
				load<typeof import('./doctor')>('./doctor').runDoctor();
				break;
			case 'figures':
				load<typeof import('./figure-command')>(
					'./figure-command',
				).runFigureCommand(args);
				break;
		}
		return typeof process.exitCode === 'number' ? process.exitCode : 0;
	} finally {
		process.exitCode = previousExitCode;
	}
}
