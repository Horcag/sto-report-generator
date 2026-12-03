import { TextRun } from 'docx';
import { JSDOM } from 'jsdom';
import { Token, Tokens } from 'marked';

import { formatStoInlineList, parseStoInlineListItems } from '@/shared/config';
import { parseCitationReferences } from '@/shared/lib/citation-syntax';
import {
	convertLatex2Math,
	convertLatex2MathWithOptions,
} from '@/shared/lib/math';

import {
	InlineDocxElement,
	MathConversionResult,
	ParserContext,
} from '../../types';
import { handleImage } from './image-handler';

export interface ParseInlineOptions {
	bold?: boolean;
	allowBold?: boolean;
	fontSizeHalfPoints?: number;
}

/**
 * Parses inline tokens (text, math, images, links) into Docx TextRuns and ImageRuns.
 */
export async function parseInline(
	inlineTokens: Token[],
	context: ParserContext,
	getCitationNum: (key: string) => number,
	replaceReferenceText: (text: string) => string,
	options?: ParseInlineOptions,
): Promise<InlineDocxElement[]> {
	const runs: InlineDocxElement[] = [];

	for (const [tokenIndex, token] of inlineTokens.entries()) {
		const left = inlineTokens
			.slice(0, tokenIndex)
			.map(item => item.raw)
			.join('');
		const right = inlineTokens
			.slice(tokenIndex + 1)
			.map(item => item.raw)
			.join('');
		const replaceRefs = (text: string): string => {
			// Parentheses may live in neighbouring tokens around an italic reference.
			if (
				/^\s*@eq:[a-zA-Z0-9_-]+\s*$/u.test(text) &&
				/\(\s*$/u.test(left) &&
				/^\s*\)/u.test(right)
			) {
				return replaceReferenceText(`(${text})`).slice(1, -1);
			}
			return replaceReferenceText(text);
		};
		switch (token.type) {
			case 'stoInlineList': {
				const inlineList = token as Token & {
					kind: string;
					value: string;
				};
				const items = parseStoInlineListItems(inlineList.value);
				if (
					inlineList.kind !== 'simple' &&
					inlineList.kind !== 'complex'
				) {
					throw new Error(
						'sto_inline_list kind must be simple or complex.',
					);
				}
				if (!items)
					throw new Error(
						'sto_inline_list requires at least two nonempty items without trailing punctuation.',
					);
				if (
					inlineList.kind === 'simple' &&
					items.some(item => /[,;]/.test(item))
				) {
					throw new Error(
						'sto_inline_list simple items must not contain commas or semicolons.',
					);
				}
				runs.push(
					new TextRun({
						text: replaceRefs(
							formatStoInlineList(inlineList.kind, items),
						),
						size: options?.fontSizeHalfPoints,
					}),
				);
				break;
			}
			case 'strong': {
				if (options?.allowBold || options?.bold) {
					const strongToken = token as Tokens.Strong;
					if (strongToken.tokens && strongToken.tokens.length > 0) {
						runs.push(
							...(await parseInline(
								strongToken.tokens,
								context,
								getCitationNum,
								replaceRefs,
								{ ...options, bold: true },
							)),
						);
					} else {
						runs.push(
							new TextRun({
								text: replaceRefs(strongToken.text),
								bold: true,
								size: options?.fontSizeHalfPoints,
							}),
						);
					}
					break;
				}
				throw new Error(
					`СТО violation: Bold text is forbidden in regular text. Use TeX math ($\\mathbf{...}$) for vectors/matrices instead. Found bold text: "${(token as Tokens.Strong).text}"`,
				);
			}
			case 'em':
				runs.push(
					new TextRun({
						text: replaceRefs((token as Tokens.Em).text),
						italics: true,
						bold: options?.bold ? true : undefined,
						size: options?.fontSizeHalfPoints,
					}),
				);
				break;
			case 'codespan':
				runs.push(
					new TextRun({
						text: (token as Tokens.Codespan).text,
						font: 'Courier New',
						bold: options?.bold ? true : undefined,
						size: options?.fontSizeHalfPoints,
					}),
				);
				break;
			case 'escape':
				runs.push(
					new TextRun({
						text: (token as Tokens.Escape).text,
						bold: options?.bold ? true : undefined,
						size: options?.fontSizeHalfPoints,
					}),
				);
				break;
			case 'html': {
				const rawHtml = (token as Tokens.HTML).raw.trim();
				if (/^<br\s*\/?>$/i.test(rawHtml)) {
					runs.push(new TextRun({ break: 1 }));
				}
				break;
			}
			case 'image':
				runs.push(
					...(await handleImage(token as Tokens.Image, context)),
				);
				break;
			case 'math': {
				const mathToken = token as Token & {
					raw: string;
					text: string;
				};
				const mathEl =
					options?.fontSizeHalfPoints !== undefined
						? convertLatex2MathWithOptions(mathToken.text, {
								fontSizeHalfPoints: options.fontSizeHalfPoints,
							})
						: convertLatex2Math(mathToken.text);
				runs.push(mathEl as unknown as MathConversionResult);
				break;
			}
			case 'text': {
				const textToken = token as Tokens.Text;
				if (textToken.tokens && textToken.tokens.length > 0) {
					runs.push(
						...(await parseInline(
							textToken.tokens,
							context,
							getCitationNum,
							replaceRefs,
							options,
						)),
					);
				} else {
					runs.push(
						...(await handleText(
							textToken,
							context,
							getCitationNum,
							replaceRefs,
							options,
						)),
					);
				}
				break;
			}
			default:
				if ('text' in token && token.raw) {
					const rawToken = token.raw;
					if (/^<br\s*\/?>$/i.test(rawToken.trim())) {
						runs.push(new TextRun({ break: 1 }));
					} else {
						runs.push(
							new TextRun({
								text: replaceRefs(rawToken),
								bold: options?.bold ? true : undefined,
								size: options?.fontSizeHalfPoints,
							}),
						);
					}
				}
				break;
		}
	}
	return runs;
}

/**
 * Handles plain text tokens, processes citations and inline math.
 */
async function handleText(
	token: Tokens.Text | Tokens.Tag,
	_context: ParserContext,
	getCitationNum: (key: string) => number,
	replaceRefs: (text: string) => string,
	options?: ParseInlineOptions,
): Promise<InlineDocxElement[]> {
	const runs: InlineDocxElement[] = [];
	let text = token.raw;

	// Numbered end-reference calls, optionally with a page locator.
	text = text.replace(/\[@([^\]]*)\]/g, (_: string, keysRaw: string) => {
		const references = parseCitationReferences(keysRaw);
		const calls = references.map(
			({ key, page }) =>
				`${getCitationNum(key)}${page ? `, ${page}` : ''}`,
		);
		return `[${calls.join(references.some(ref => ref.page) ? '; ' : ', ')}]`;
	});

	// Replace references @fig:key, etc.
	text = replaceRefs(text);

	if (text.includes('&')) {
		// Decode once, after authored citation/reference syntax is processed.
		// A textarea keeps decoded HTML-looking characters as literal text.
		const decoder = JSDOM.fragment('<textarea></textarea>')
			.firstChild as Element;
		decoder.innerHTML = text;
		text = decoder.textContent ?? '';
	}
	if (text.length > 0) {
		runs.push(
			new TextRun({
				text: text,
				bold: options?.bold ? true : undefined,
				size: options?.fontSizeHalfPoints,
			}),
		);
	}

	return runs;
}
