import { AlignmentType, Paragraph, TextRun } from 'docx';
import { marked, Tokens as MarkedTokens, Token } from 'marked';

import { STO_RULES } from '@/shared/config';
import { startsWithLowercaseSentence } from '@/shared/lib/math';

import {
	DocxElement,
	InlineDocxElement,
	ParserContext,
	ProcessTokensContext,
} from '../../types';
import { handleBlockMath } from './math-handler';

function visibleInlineText(tokens: Token[]): string {
	return tokens
		.map(token => {
			if (token.type === 'math' || token.type === 'image')
				return '\uFFFC';
			if ('tokens' in token && token.tokens)
				return visibleInlineText(token.tokens);
			return 'text' in token ? token.text : token.raw;
		})
		.join('');
}

export function isFormulaSentenceContinuation(
	previous: string,
	following: string,
): boolean {
	return (
		/,\s*(?:\((?:@eq:[a-zA-Z0-9_-]+|\d+)\))?\s*\$\$$/u.test(
			previous.trim(),
		) &&
		startsWithLowercaseSentence(
			visibleInlineText(marked.Lexer.lexInline(following.trim())),
		)
	);
}

function isReferatKeywordsParagraph(text: string): boolean {
	const trimmed = text.trim();
	if (!trimmed.includes(',') || !/[A-ZА-ЯЁ]/.test(trimmed)) {
		return false;
	}

	const keywords = trimmed
		.replace(/[.]$/, '')
		.split(',')
		.map(item => item.trim())
		.filter(Boolean);

	return (
		keywords.length >= STO_RULES.referat.keywordCount.min &&
		keywords.length <= STO_RULES.referat.keywordCount.max &&
		trimmed === trimmed.toUpperCase()
	);
}

function cleanCaptionTokens(tokens?: Token[]): Token[] {
	if (!tokens || tokens.length === 0) {
		return [];
	}
	const result = [...tokens];
	const lastIndex = result.length - 1;
	const last = result[lastIndex];
	if (last.type === 'text') {
		const textToken = last as MarkedTokens.Text;
		const anchorPattern =
			/\s*(?:\(@(?:fig|tab):[a-zA-Z0-9_-]+\)|@(fig|tab):[a-zA-Z0-9_-]+)\s*$/;
		const cleanedText = textToken.text.replace(anchorPattern, '');
		const cleanedRaw = textToken.raw.replace(anchorPattern, '');
		if (cleanedText !== textToken.text) {
			result[lastIndex] = {
				...textToken,
				text: cleanedText,
				raw: cleanedRaw,
			};
		}
	}
	return result;
}

/**
 * Handles paragraph tokens and converts them to Docx Paragraphs or Tables (for math blocks).
 */
export async function handleParagraph(
	token: MarkedTokens.Paragraph,
	context: ParserContext,
	parseInline: (tokens: Token[]) => Promise<InlineDocxElement[]>,
	currentContext: ProcessTokensContext,
): Promise<DocxElement[]> {
	const text = token.text;

	// Check for block math. We use a more robust split to handle multiple blocks
	// and ensure they are processed as separate Table elements for centering.
	if (text.includes('$$')) {
		const parts = text.split(/(\$\$[\s\S]+?\$\$)/g);
		const result: DocxElement[] = [];
		for (const [partIndex, part] of parts.entries()) {
			const match = part.match(/^\$\$([\s\S]+?)\$\$/);
			if (match) {
				const following =
					parts.slice(partIndex + 1).find(value => value.trim()) ??
					'';
				const keepWithExplanation =
					/^где(?:\s|:)/iu.test(following.trim()) ||
					(!following &&
						currentContext.keepFormulaWithExplanation === true);
				result.push(
					await handleBlockMath(
						match[1].trim(),
						context,
						keepWithExplanation,
					),
				);
			} else if (part.trim().length > 0) {
				// Handle potential text around math blocks in the same paragraph
				// though usually STO expects math blocks to be separate
				result.push(
					new Paragraph({
						style: 'Normal',
						indent:
							(partIndex === 0 &&
								currentContext.continuesFormulaSentence) ||
							isFormulaSentenceContinuation(
								parts[partIndex - 1] ?? '',
								part,
							)
								? { firstLine: 0 }
								: undefined,
						children: await parseInline([
							{ type: 'text', raw: part, text: part } as Token,
						]),
					}),
				);
			}
		}
		if (result.length > 0) return result;
	}

	const panelLabel = /^\\sto_figure_panel\{([абвгдеж])\}$/u.exec(text.trim());
	if (panelLabel) {
		return [
			new Paragraph({
				style: 'FigurePanelLabel',
				children: [new TextRun(`${panelLabel[1]})`)],
			}),
		];
	}

	if (token.tokens?.every(item => item.type === 'image')) {
		return [
			new Paragraph({
				style: 'Figure',
				alignment: AlignmentType.CENTER,
				indent: { firstLine: 0 },
				keepNext: true,
				children: await parseInline(token.tokens),
			}),
		];
	}

	if (currentContext.isStoList) {
		const itemTokens = token.tokens || [];
		const parenthesizedItem = token as MarkedTokens.Paragraph & {
			stoParenthesizedListItem?: boolean;
			stoParenthesizedIndentLevel?: number;
		};

		if (parenthesizedItem.stoParenthesizedListItem) {
			const indentLevel =
				parenthesizedItem.stoParenthesizedIndentLevel ?? 0;
			return [
				new Paragraph({
					style: 'ListParagraph',
					indent: {
						left:
							indentLevel *
							STO_RULES.typography.nestedListIndentStepDxa,
						firstLine: STO_RULES.typography.firstLineIndentDxa,
					},
					children: await parseInline(itemTokens),
				}),
			];
		}

		if (itemTokens.length > 0 && itemTokens[0].type === 'text') {
			itemTokens[0].raw = itemTokens[0].raw.replace(
				/^(?:-|\*|\d+\.)\s+/,
				'',
			);
			itemTokens[0].text = itemTokens[0].text.replace(
				/^(?:-|\*|\d+\.)\s+/,
				'',
			);
		}
		return [
			new Paragraph({
				style: 'ListParagraph',
				indent: {
					left: 0,
					firstLine: STO_RULES.typography.firstLineIndentDxa,
				},
				numbering:
					currentContext.listType === 'ordered'
						? {
								reference: 'ordered-numbering',
								level: 0,
								instance: currentContext.instance,
							}
						: {
								reference: 'list-numbering',
								level: 0,
								instance: currentContext.instance,
							},
				children: await parseInline(itemTokens),
			}),
		];
	}

	if (
		/^(?:Рисунок|Рис\.)\s*(?:@fig:[a-zA-Z0-9_-]+|(?:[А-Я]\.)?\d+)/.test(
			text.trim(),
		)
	) {
		return [
			new Paragraph({
				style: 'FigureCaption',
				children: await parseInline(cleanCaptionTokens(token.tokens)),
			}),
		];
	}

	const isTableContinuation =
		/^Продолжение таблицы\s+(?:[А-Я]\.)?\d+(?:\.\d+)?$/u.test(text.trim());
	if (
		isTableContinuation ||
		/^Таблица\s*(?:@tab:[a-zA-Z0-9_-]+|(?:[А-Я]\.)?\d+)/.test(text.trim())
	) {
		return [
			new Paragraph({
				style: 'TableCaption',
				pageBreakBefore: isTableContinuation || undefined,
				children: await parseInline(cleanCaptionTokens(token.tokens)),
			}),
		];
	}

	if (
		currentContext.structuralHeading === 'РЕФЕРАТ' &&
		isReferatKeywordsParagraph(text)
	) {
		return [
			new Paragraph({
				style: 'ReferatKeywords',
				alignment: AlignmentType.JUSTIFIED,
				spacing: {
					before: STO_RULES.referat.keywordParagraph.spacingBeforeDxa,
					after: STO_RULES.referat.keywordParagraph.spacingAfterDxa,
					line: STO_RULES.typography.normalLineSpacingDxa,
					lineRule: 'auto',
				},
				indent: {
					left: 0,
					right: 0,
					firstLine: STO_RULES.typography.firstLineIndentDxa,
				},
				children: [
					new TextRun({
						text: text.trim(),
						allCaps: true,
					}),
				],
			}),
		];
	}

	return [
		new Paragraph({
			style: 'Normal',
			indent:
				text.trim().startsWith('где') ||
				currentContext.continuesFormulaSentence
					? { firstLine: 0 }
					: undefined,
			children: await parseInline(token.tokens || []),
		}),
	];
}

/**
 * Handles list tokens and converts them to Docx Paragraphs with numbering.
 */
export async function handleList(
	token: MarkedTokens.List,
	context: ParserContext,
	parseInline: (tokens: Token[]) => Promise<InlineDocxElement[]>,
	processTokens: (
		tokens: Token[],
		currentContext?: ProcessTokensContext,
	) => Promise<DocxElement[]>,
	currentContext: ProcessTokensContext = {},
	listLevel: number = 0,
): Promise<DocxElement[]> {
	if (listLevel === 0) {
		context.listInstanceCounter++;
	}
	const instance = context.listInstanceCounter;
	const elements: DocxElement[] = [];

	for (const item of token.items) {
		// Separation of inline vs nested block tokens
		const textTokens = item.tokens.filter((t: Token) => t.type !== 'list');
		const nestedListTokens = item.tokens.filter(
			(t: Token) => t.type === 'list',
		);

		elements.push(
			new Paragraph({
				style: 'ListParagraph',
				numbering: token.ordered
					? {
							reference: 'ordered-numbering',
							level: listLevel,
							instance: instance,
						}
					: {
							reference: 'list-numbering',
							level: listLevel,
							instance: instance,
						},
				children: await parseInline(textTokens),
			}),
		);

		for (const nestedList of nestedListTokens) {
			elements.push(
				...(await handleList(
					nestedList as MarkedTokens.List,
					context,
					parseInline,
					processTokens,
					currentContext,
					listLevel + 1,
				)),
			);
		}
	}
	return elements;
}

export { computeTableColumnWidths, handleTable } from './table-handler';
