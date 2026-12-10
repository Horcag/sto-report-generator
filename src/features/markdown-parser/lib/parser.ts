import { AlignmentType, Paragraph, TextRun } from 'docx';
import { marked, Token, Tokens } from 'marked';

import {
	getNumberedHeadingStyleId,
	parseAppendixHeading,
} from '@/shared/config';
import {
	parseTableFontSizeDirective,
	parseTableMergeDirective,
	TableFontSizeDirective,
	TableMergeDirective,
} from '@/shared/lib/docx';
import {
	collectFigureTokenOccurrences,
	FigurePlan,
	FigureSettings,
	loadFigureSettings,
} from '@/shared/lib/figures';
import { mathJaxReady } from '@/shared/lib/math';

import { loadBibliography } from './parser/bibliography-loader';
import { getCitationNumber } from './parser/citation-registry';
import {
	handleList,
	handleParagraph,
	handleTable,
	isFormulaSentenceContinuation,
} from './parser/handlers/block-handlers';
import { parseInline } from './parser/handlers/inline-parser';
import { handleStoFlag } from './parser/handlers/sto-handler';
import { ReferenceRegistry } from './parser/reference-registry';
import { readTableNotes } from './parser/table-notes';
import {
	BibItem,
	DocxElement,
	InlineDocxElement,
	ParserContext,
	ProcessTokensContext,
	StoFlagToken,
} from './types';
import {
	mathExtension,
	stoExtension,
	stoInlineListExtension,
} from './utils/extensions';

marked.use({
	extensions: [stoExtension, mathExtension, stoInlineListExtension],
});

function stripExpectedHeadingNumber(
	tokens: Token[] | undefined,
	expectedNumber: string,
): Token[] {
	if (!tokens || tokens.length === 0) {
		return [];
	}
	const first = tokens[0];
	if (first.type === 'text') {
		const textToken = first as Tokens.Text;
		const escapedNumber = expectedNumber.replaceAll('.', String.raw`\.`);
		const expectedPrefix = new RegExp(`^${escapedNumber}\\.?\\s+`);
		const cleanedText = textToken.text.replace(expectedPrefix, '');
		const cleanedRaw = textToken.raw.replace(expectedPrefix, '');
		if (cleanedText !== textToken.text) {
			return [
				{
					...textToken,
					text: cleanedText,
					raw: cleanedRaw,
				},
				...tokens.slice(1),
			];
		}
	}
	return tokens;
}

export interface MarkdownParserOptions {
	sourceDir?: string;
	figureSettings?: FigureSettings;
	figurePlans?: FigurePlan[];
}

class MarkdownParser {
	private context: ParserContext;
	private references: ReferenceRegistry;
	private readonly headingCounters = Array.from({ length: 6 }, () => 0);
	private appendix: string | undefined;
	private readonly appendixHeadingCounters = Array.from(
		{ length: 6 },
		() => 0,
	);

	constructor(bibDb: BibItem[] = [], options: MarkdownParserOptions = {}) {
		this.context = {
			itemMap: new Map<string, string>(),
			citations: [],
			bibDb,
			listInstanceCounter: 0,
			sourceDir: options.sourceDir,
			figureSettings:
				options.figureSettings ??
				loadFigureSettings(options.sourceDir ?? process.cwd()),
			figurePlans: options.figurePlans ?? [],
			figureIds: new WeakMap(),
			figureCounter: 0,
		};
		this.references = new ReferenceRegistry(this.context.itemMap);
	}

	public async parse(tokens: Token[]): Promise<DocxElement[]> {
		this.bindFigureIds(tokens);
		this.references.assignNumbers(tokens);
		return this.processTokens(tokens);
	}

	private bindFigureIds(tokens: Token[]): void {
		const occurrences = collectFigureTokenOccurrences(tokens);
		for (const occurrence of occurrences)
			this.context.figureIds!.set(occurrence.token, occurrence.id);
		this.context.figureCounter = occurrences.length;
	}

	private getCitationNum = (key: string): number =>
		getCitationNumber(this.context, key);

	private replaceRefs = (text: string): string =>
		this.references.replaceRefs(text);

	private getExpectedHeadingNumber(depth: number): string {
		const index = Math.max(0, Math.min(depth - 1, 5));
		const counters = this.appendix
			? this.appendixHeadingCounters
			: this.headingCounters;
		counters[index] += 1;
		counters.fill(0, index + 1);
		return `${this.appendix ? `${this.appendix}.` : ''}${counters.slice(0, index + 1).join('.')}`;
	}

	private async processTokens(
		tokensToProcess: Token[],
		currentContext: ProcessTokensContext = {},
	): Promise<DocxElement[]> {
		const elements: DocxElement[] = [];
		let activeStructuralHeading = currentContext.structuralHeading;
		let pendingTableWidths: number[] | undefined;
		let pendingTableMerge: TableMergeDirective | undefined;
		let pendingTableFontSize: TableFontSizeDirective | undefined;
		for (
			let tokenIndex = 0;
			tokenIndex < tokensToProcess.length;
			tokenIndex++
		) {
			const token = tokensToProcess[tokenIndex];
			let nextIndex = tokenIndex + 1;
			while (
				tokensToProcess[nextIndex]?.type === 'space' ||
				(tokensToProcess[nextIndex]?.type === 'html' &&
					/^<!--[\s\S]*-->$/u.test(
						tokensToProcess[nextIndex].raw.trim(),
					))
			)
				nextIndex++;
			const next = tokensToProcess[nextIndex];
			let previousIndex = tokenIndex - 1;
			while (
				tokensToProcess[previousIndex]?.type === 'space' ||
				(tokensToProcess[previousIndex]?.type === 'html' &&
					/^<!--[\s\S]*-->$/u.test(
						tokensToProcess[previousIndex].raw.trim(),
					))
			)
				previousIndex--;
			const previous = tokensToProcess[previousIndex];
			const tokenContext: ProcessTokensContext = {
				...currentContext,
				continuesFormulaSentence:
					token.type === 'paragraph' &&
					previous?.type === 'paragraph' &&
					isFormulaSentenceContinuation(
						(previous as Tokens.Paragraph).text,
						(token as Tokens.Paragraph).text,
					),
				keepFormulaWithExplanation:
					next?.type === 'paragraph' &&
					/^где(?:\s|:)/iu.test(
						(next as Tokens.Paragraph).text.trim(),
					),
				structuralHeading: activeStructuralHeading,
			};
			if (token.type !== 'space' && token.type !== 'html') {
				// Clear pending widths if intervening content appears before table,
				// unless this content is a table caption paragraph ("Таблица X...")
				const isTableCaption =
					token.type === 'paragraph' &&
					/^(?:Таблица|Продолжение таблицы)\s+(?:[А-Я]\.)?\d+/i.test(
						((token as Tokens.Paragraph).text || '')
							.replace(/[*_#]/g, '')
							.trim(),
					);
				if (token.type !== 'table' && !isTableCaption) {
					pendingTableWidths = undefined;
					pendingTableMerge = undefined;
					pendingTableFontSize = undefined;
				}
			}
			switch (token.type) {
				case 'html': {
					const rawHtml =
						(token as Tokens.HTML).raw ||
						(token as Tokens.HTML).text ||
						'';
					const match = rawHtml.match(
						/<!--\s*widths:\s*([0-9\s,%.]+)\s*-->/i,
					);
					if (match) {
						const parts = match[1]
							.split(',')
							.map(s => parseFloat(s.trim().replace('%', '')))
							.filter(n => !isNaN(n) && n > 0);
						if (parts.length > 0) {
							pendingTableWidths = parts;
						}
					}
					const mergeDirective = parseTableMergeDirective(rawHtml);
					if (mergeDirective) {
						pendingTableMerge = mergeDirective;
					}
					const fontSizeDirective =
						parseTableFontSizeDirective(rawHtml);
					if (fontSizeDirective) {
						pendingTableFontSize = fontSizeDirective;
					}
					break;
				}
				case 'stoFlag': {
					const stoToken = token as unknown as StoFlagToken;
					let headingIndex = tokenIndex + 1;
					while (tokensToProcess[headingIndex]?.type === 'space')
						headingIndex++;
					const nextHeading = tokensToProcess[headingIndex];
					const legacyAppendixTitle =
						stoToken.flagType === 'structural_heading' &&
						/^ПРИЛОЖЕНИЕ\s+[А-Я]$/i.test(
							stoToken.text?.trim() ?? '',
						) &&
						nextHeading?.type === 'heading' &&
						(nextHeading as Tokens.Heading).depth === 1
							? (nextHeading as Tokens.Heading).text.trim()
							: undefined;
					const appendix =
						stoToken.flagType === 'appendix'
							? stoToken.appendix &&
								parseAppendixHeading(
									stoToken.appendix.label,
									stoToken.appendix.title,
								)
							: legacyAppendixTitle
								? parseAppendixHeading(
										stoToken.text!.trim().split(/\s+/)[1],
										legacyAppendixTitle,
									)
								: undefined;
					if (appendix) {
						this.appendix = appendix.label;
						this.appendixHeadingCounters.fill(0);
					}
					elements.push(
						...(await handleStoFlag(
							appendix
								? {
										...stoToken,
										flagType: 'appendix',
										appendix,
									}
								: stoToken,
							this.context,
							this.processTokens.bind(this),
							tokenContext,
							tks =>
								parseInline(
									tks,
									this.context,
									this.getCitationNum,
									this.replaceRefs,
								),
						)),
					);
					if (legacyAppendixTitle) tokenIndex = headingIndex;
					if (
						(token as unknown as StoFlagToken).flagType ===
						'structural_heading'
					) {
						activeStructuralHeading = (
							(token as unknown as StoFlagToken).text || ''
						)
							.trim()
							.toUpperCase();
						if (!appendix) this.appendix = undefined;
					}
					break;
				}
				case 'heading': {
					activeStructuralHeading = undefined;
					const headingToken = token as Tokens.Heading;
					const expectedNumber = this.getExpectedHeadingNumber(
						headingToken.depth,
					);
					elements.push(
						new Paragraph({
							style: this.appendix
								? 'AppendixSectionHeading'
								: getNumberedHeadingStyleId(headingToken.depth),
							children: [
								...(this.appendix
									? [new TextRun(`${expectedNumber} `)]
									: []),
								...(await parseInline(
									stripExpectedHeadingNumber(
										headingToken.tokens,
										expectedNumber,
									),
									this.context,
									this.getCitationNum,
									this.replaceRefs,
								)),
							],
						}),
					);
					break;
				}
				case 'paragraph':
					elements.push(
						...(await handleParagraph(
							token as Tokens.Paragraph,
							this.context,
							tks =>
								parseInline(
									tks,
									this.context,
									key => getCitationNumber(this.context, key),
									text => this.references.replaceRefs(text),
								),
							tokenContext,
						)),
					);
					break;
				case 'list':
					elements.push(
						...(await handleList(
							token as Tokens.List,
							this.context,
							tks =>
								parseInline(
									tks,
									this.context,
									key => getCitationNumber(this.context, key),
									text => this.references.replaceRefs(text),
								),
							this.processTokens.bind(this),
							tokenContext,
						)),
					);
					break;
				case 'table': {
					const notes: InlineDocxElement[][] = [];
					const noteBlock = readTableNotes(
						tokensToProcess,
						tokenIndex,
					);
					for (const text of noteBlock.texts) {
						notes.push(
							await parseInline(
								marked.Lexer.lexInline(text),
								this.context,
								this.getCitationNum,
								this.replaceRefs,
							),
						);
					}
					tokenIndex = noteBlock.lastIndex;
					const nextContent = tokensToProcess
						.slice(tokenIndex + 1)
						.find(
							next =>
								next.type !== 'space' && next.type !== 'html',
						);
					const hasContinuationCaption =
						nextContent?.type === 'paragraph' &&
						/^Продолжение таблицы\s+(?:[А-Я]\.)?\d+(?:\.\d+)?$/u.test(
							(nextContent as Tokens.Paragraph).text.trim(),
						);
					if (notes.length && hasContinuationCaption) {
						throw new Error(
							'Table notes must follow the final table segment.',
						);
					}
					elements.push(
						await handleTable(
							token as Tokens.Table,
							(tks, opts) =>
								parseInline(
									tks,
									this.context,
									key => getCitationNumber(this.context, key),
									text => this.references.replaceRefs(text),
									opts,
								),
							pendingTableWidths,
							hasContinuationCaption,
							notes,
							pendingTableMerge,
							pendingTableFontSize,
						),
					);
					pendingTableWidths = undefined;
					pendingTableMerge = undefined;
					pendingTableFontSize = undefined;
					break;
				}
				case 'space':
					break;
				case 'code': {
					const codeToken = token as Tokens.Code;
					// Fenced code is literal text. DOCX escapes XML characters when packed.
					const lines = codeToken.text.split('\n');
					const runs = lines.map((line, index) => {
						return new TextRun({
							text: line,
							font: 'Courier New',
							size: 20, // 10pt is typical for code, smaller than 14pt body
							break: index > 0 ? 1 : 0,
						});
					});
					elements.push(
						new Paragraph({
							style: 'Normal', // We can use Normal but override font
							alignment: AlignmentType.LEFT, // Avoid justified stretching in code blocks
							spacing: {
								before: 0,
								after: 0,
								line: 240,
								lineRule: 'auto',
							}, // Single line spacing for compact code
							indent: { left: 0, firstLine: 0 },
							children: runs,
						}),
					);
					break;
				}
				default:
					console.warn(`Unhandled token type: ${token.type}`);
					break;
			}
		}
		return elements;
	}
}

export async function parseMarkdownToDocx(
	markdownText: string,
	metadata: Record<string, unknown> = {},
	options: MarkdownParserOptions = {},
): Promise<DocxElement[]> {
	await mathJaxReady();

	const bibDb = loadBibliography(metadata, options.sourceDir);
	const normalizedText = markdownText.replace(/—/g, '–');
	const tokens = marked.lexer(normalizedText);

	const parser = new MarkdownParser(bibDb, options);
	return parser.parse(tokens);
}
