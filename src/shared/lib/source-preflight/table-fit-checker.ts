import {
	computeTableColumnWidthsFromRows,
	DEFAULT_TABLE_FONT_PT,
	fontScaleFromPoints,
	isMergeSentinel,
	parseTableFontSizeDirective,
	parseTableMergeDirective,
	resolveTableFontSizes,
	resolveTableMergeGrid,
	sumSpanWidth,
	TABLE_CELL_HORIZONTAL_MARGIN_DXA,
	TABLE_CODE_CHARACTER_WIDTH_DXA,
	TableFontSizeDirective,
	TableMergeDirective,
} from '../docx';
import type { SourcePreflightIssue } from './types';
import { issue } from './utils';

interface PrecedingTableDirectives {
	widths?: number[];
	merge?: TableMergeDirective;
	fontSize?: { directive: TableFontSizeDirective; line: number };
}

function findPrecedingTableDirectives(
	lines: string[],
	headerLineIndex: number,
): PrecedingTableDirectives {
	const result: PrecedingTableDirectives = {};
	for (let idx = headerLineIndex - 1; idx >= 0; idx--) {
		const trimmed = lines[idx].trim();
		if (!trimmed) continue;
		const widthsMatch = trimmed.match(
			/^<!--\s*widths:\s*([0-9\s,%.]+)\s*-->$/i,
		);
		if (widthsMatch) {
			const parts = widthsMatch[1]
				.split(',')
				.map(s => Number.parseFloat(s.trim().replace('%', '')))
				.filter(n => !Number.isNaN(n) && n > 0);
			if (parts.length > 0 && !result.widths) result.widths = parts;
			continue;
		}
		const merge = parseTableMergeDirective(trimmed);
		if (merge) {
			result.merge ??= merge;
			continue;
		}
		const fontSize = parseTableFontSizeDirective(trimmed);
		if (fontSize) {
			result.fontSize ??= { directive: fontSize, line: idx + 1 };
			continue;
		}
		if (/^(?:Таблица|Продолжение таблицы)\s+/i.test(trimmed)) continue;
		break;
	}
	return result;
}

/**
 * Empirically calibrated 14 pt Times New Roman character widths (in DXA).
 * 20 DXA = 1 pt. Matches Word's rendering within ~3% on Russian & Latin text.
 */
function plainTokenDxa14(token: string): number {
	let width = 0;
	for (const ch of token) {
		if (/[.,:;!|'ilI1j()[\]]/u.test(ch)) width += 75;
		else if (/[MWЖШЩЮФmшщю]/u.test(ch)) width += 185;
		else if (/[A-ZА-ЯЁ]/u.test(ch)) width += 160;
		else if (/[0-9]/u.test(ch)) width += 140;
		else width += 134;
	}
	return width;
}

/**
 * Empirically calibrated 14 pt Cambria Math character widths (in DXA).
 */
function mathAtomDxa14(text: string): number {
	let width = 0;
	for (const ch of text) {
		if (ch === ' ') width += 135;
		else if (/[.,:;!|'ilIj()]/u.test(ch)) width += 80;
		else if (/[MWmЖШЩЮФ]/u.test(ch)) width += 195;
		else if (/[A-ZА-ЯЁ]/u.test(ch)) width += 165;
		else if (/[0-9]/u.test(ch)) width += 154;
		else if (/[=<>+\-±≤≥≈→]/u.test(ch)) width += 300;
		else width += 140;
	}
	return width;
}

function stripLatexCommandsForWidth(latex: string): string {
	return (
		latex
			.replace(
				/\\(?:stoabbr|stovec|stomat|stotemp|stoelem|text|mathrm|mathbf|operatorname)\{([^{}]*)\}/g,
				'$1',
			)
			.replace(/\\(?:,|;|:|!|quad|qquad|\s)/g, '\u00A0')
			.replace(/\\cdot/g, '·')
			.replace(/\\times/g, '×')
			.replace(/\\le(?:q)?/g, '≤')
			.replace(/\\ge(?:q)?/g, '≥')
			.replace(/\\approx/g, '≈')
			.replace(/\\to/g, '→')
			.replace(/\\[a-zA-Z]+/g, 'X')
			.replace(/[{}]/g, '')
			// Ordinary TeX math spaces are ignored by OMML; only explicit spaces (\ , \, etc.) contribute width.
			.replace(/ /g, '')
			.replace(/\u00A0/g, ' ')
			.trim()
	);
}

function estimateMathExpressionDxa14(latex: string): number {
	// Subscripts/superscripts occupy ~70% width of base characters.
	let total = 0;
	const parts = latex.split(/([_^]\{[^{}]*\}|[_^][a-zA-Z0-9])/g);
	for (const part of parts) {
		if (!part) continue;
		if (/^[_^]/.test(part)) {
			const inner = stripLatexCommandsForWidth(part.slice(1));
			total += mathAtomDxa14(inner) * 0.72;
		} else {
			total += mathAtomDxa14(stripLatexCommandsForWidth(part));
		}
	}
	return total;
}

interface OverflowFinding {
	token: string;
	requiredDxa: number;
}

function findWorstUnbreakableToken(
	cellText: string,
	fontPt: number,
): OverflowFinding | null {
	const scale = fontPt / DEFAULT_TABLE_FONT_PT;
	let worst: OverflowFinding | null = null;
	const consider = (token: string, requiredDxa: number) => {
		if (!token) return;
		if (!worst || requiredDxa > worst.requiredDxa) {
			worst = { token, requiredDxa };
		}
	};

	// 1. Inline code spans (Courier New, breaks only on spaces).
	for (const match of cellText.matchAll(/`([^`]+)`/g)) {
		for (const part of match[1].split(/\s+/u)) {
			consider(
				part,
				Array.from(part).length *
					TABLE_CODE_CHARACTER_WIDTH_DXA *
					scale,
			);
		}
	}

	// 2. Inline math unbreakable identifiers (e.g. \stoabbr{BlockDim}).
	for (const match of cellText.matchAll(/\$([^$]+)\$/g)) {
		const expr = match[1];
		for (const ident of expr.matchAll(
			/\\(?:stoabbr|text|mathrm|operatorname|mathbf)\{([^{}]+)\}/g,
		)) {
			for (const word of ident[1].split(/[\s/\-–]+/u)) {
				consider(word, mathAtomDxa14(word) * scale);
			}
		}
	}

	// 3. Plain text words (outside code & math).
	const plain = cellText
		.replace(/`[^`]*`/g, ' ')
		.replace(/\$[^$]*\$/g, ' ')
		.replace(/<br\s*\/?\s*>/gi, ' ')
		.replace(/<[^>]+>/g, '')
		.replace(/[*_]/g, '');
	for (const word of plain.split(/[\s/\-–—]+/u)) {
		const trimmed = word.replace(/^[([{"«]+|[)\]},"».;:!?]+$/gu, '');
		if (trimmed.length < 3) continue;
		consider(trimmed, plainTokenDxa14(trimmed) * scale);
	}

	return worst;
}

function findWrappingHeaderFormula(
	cellText: string,
	fontPt: number,
	innerDxa: number,
): OverflowFinding | null {
	const scale = fontPt / DEFAULT_TABLE_FONT_PT;
	for (const match of cellText.matchAll(/\$([^$]+)\$/g)) {
		const expr = match[1];
		// Only flag formulas with a binary relation/operator that Word splits across lines.
		if (!/(?:=|<|>|\\le|\\ge|\\approx|\\to)/.test(expr)) continue;
		const estimated = estimateMathExpressionDxa14(expr) * scale;
		if (estimated > innerDxa * 1.02) {
			return { token: `$${expr}$`, requiredDxa: estimated };
		}
	}
	return null;
}

function dxaToPt(dxa: number): string {
	return `${(dxa / 20).toFixed(1)} pt`;
}

export function validateTableFit(
	file: string,
	lines: string[],
	headerLineIndex: number,
	headers: string[],
	bodyRows: string[][],
	issues: SourcePreflightIssue[],
): void {
	const directives = findPrecedingTableDirectives(lines, headerLineIndex);

	if (directives.fontSize?.directive.mode === 'invalid') {
		issues.push(
			issue(
				'table-font-size-invalid',
				directives.fontSize.directive.error ??
					'Invalid table font-size directive.',
				file,
				directives.fontSize.line,
				'error',
			),
		);
	}

	const fontSizes = resolveTableFontSizes(directives.fontSize?.directive);
	if (
		directives.fontSize?.directive.mode === 'valid' &&
		(fontSizes.headerPt < 12 || fontSizes.bodyPt < 12)
	) {
		issues.push(
			issue(
				'table-font-size-compact',
				`Table uses compact font size below 12 pt (header=${fontSizes.headerPt} pt, body=${fontSizes.bodyPt} pt). Under STO/GOST 7.32-2017, keep 10–11.5 pt only for dense wide tables.`,
				file,
				directives.fontSize.line,
				'hint',
			),
		);
	}

	if (headers.length === 0) return;
	const mergeGrid = resolveTableMergeGrid(
		headers,
		bodyRows,
		directives.merge,
	);
	const colWidths = computeTableColumnWidthsFromRows(
		headers,
		bodyRows,
		directives.widths,
		mergeGrid,
		fontScaleFromPoints(Math.max(fontSizes.headerPt, fontSizes.bodyPt)),
	);

	// 1. Inspect header cells for mid-word breaks, clipping, and formula splits.
	for (let c = 0; c < headers.length; c++) {
		const meta = mergeGrid.header[c];
		if (meta?.coveredByLeft) continue;
		const raw = headers[c] ?? '';
		if (isMergeSentinel(raw)) continue;
		const colSpan = meta?.colSpan ?? 1;
		const innerDxa = Math.max(
			100,
			sumSpanWidth(colWidths, c, colSpan) -
				2 * TABLE_CELL_HORIZONTAL_MARGIN_DXA,
		);

		const worstWord = findWorstUnbreakableToken(raw, fontSizes.headerPt);
		if (worstWord && worstWord.requiredDxa > innerDxa * 1.03) {
			issues.push(
				issue(
					'table-header-word-overflow',
					`Header column ${c + 1} token "${worstWord.token}" (~${dxaToPt(worstWord.requiredDxa)} at ${fontSizes.headerPt} pt) exceeds available cell width (~${dxaToPt(innerDxa)}) and may clip or break mid-word. Widen column ${c + 1} or add <!-- font-size: header=12 -->.`,
					file,
					headerLineIndex + 1,
					'warning',
				),
			);
			continue;
		}

		const wrappingFormula = findWrappingHeaderFormula(
			raw,
			fontSizes.headerPt,
			innerDxa,
		);
		if (wrappingFormula) {
			issues.push(
				issue(
					'table-header-formula-wrap',
					`Header column ${c + 1} formula ${wrappingFormula.token} (~${dxaToPt(wrappingFormula.requiredDxa)} at ${fontSizes.headerPt} pt) exceeds available cell width (~${dxaToPt(innerDxa)}) and will split across two lines in Word. Widen column ${c + 1} or add <!-- font-size: header=12 -->.`,
					file,
					headerLineIndex + 1,
					'warning',
				),
			);
		}
	}

	// 2. Inspect body cells for severe unbreakable-token overflow (at most 1 warning per column).
	const reportedBodyCols = new Set<number>();
	for (let r = 0; r < bodyRows.length; r++) {
		const row = bodyRows[r];
		for (let c = 0; c < Math.min(row.length, headers.length); c++) {
			if (reportedBodyCols.has(c)) continue;
			const meta = mergeGrid.body[r]?.[c];
			if (meta?.coveredByLeft || meta?.vMerge === 'continue') continue;
			const raw = row[c] ?? '';
			if (isMergeSentinel(raw)) continue;
			const colSpan = meta?.colSpan ?? 1;
			const innerDxa = Math.max(
				100,
				sumSpanWidth(colWidths, c, colSpan) -
					2 * TABLE_CELL_HORIZONTAL_MARGIN_DXA,
			);
			const worstWord = findWorstUnbreakableToken(raw, fontSizes.bodyPt);
			if (worstWord && worstWord.requiredDxa > innerDxa * 1.08) {
				reportedBodyCols.add(c);
				issues.push(
					issue(
						'table-cell-word-overflow',
						`Column ${c + 1} token "${worstWord.token}" (~${dxaToPt(worstWord.requiredDxa)} at ${fontSizes.bodyPt} pt) exceeds available cell width (~${dxaToPt(innerDxa)}) and may break mid-word or clip. Widen column ${c + 1} or add <!-- font-size: 12 -->.`,
						file,
						headerLineIndex + 3 + r,
						'warning',
					),
				);
			}
		}
	}
}
