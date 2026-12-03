import { DEFAULT_TABLE_FONT_PT } from './table-font-size';
import { isMergeSentinel, ResolvedMergeCell } from './table-merge';

export const TOTAL_TABLE_WIDTH_DXA = 9355; // A4 (11906) - Left margin (1701) - Right margin (850)
export const TABLE_CELL_HORIZONTAL_MARGIN_DXA = 108; // Normal Table in the canonical DOTM
export const TABLE_CELL_VERTICAL_MARGIN_DXA = 57; // 1 mm keeps text clear of cell borders
export const TABLE_CODE_CHARACTER_WIDTH_DXA = 175; // Courier New 14 pt is about 168 DXA per character
export const MIN_COLUMN_WIDTH_DXA = 720;

export function visibleTextWidth(text: string): number {
	const clean = text
		.replace(/<br\s*\/?\s*>/gi, '\n')
		.replace(/<[^>]+>/g, '')
		.replace(/[*_`]/g, '');
	return Math.max(
		...clean.split('\n').map(line =>
			Array.from(line).reduce((width, char) => {
				if (/\s/u.test(char)) return width + 0.35;
				if (/[.,:;!|'ijlI1]/u.test(char)) return width + 0.45;
				if (/[MWЖШЩЮФ]/u.test(char)) return width + 1.25;
				return width + 1;
			}, 0),
		),
	);
}

function normalizeWidths(weights: number[], minimumWidths: number[]): number[] {
	const floors = minimumWidths.map(width =>
		Math.max(MIN_COLUMN_WIDTH_DXA, width),
	);
	const available = TOTAL_TABLE_WIDTH_DXA - floors.reduce((a, b) => a + b, 0);
	if (available <= 0) {
		const base =
			MIN_COLUMN_WIDTH_DXA * floors.length <= TOTAL_TABLE_WIDTH_DXA
				? MIN_COLUMN_WIDTH_DXA
				: Math.floor(TOTAL_TABLE_WIDTH_DXA / floors.length);
		const extras = floors.map(width => width - base);
		const extraSum = extras.reduce((a, b) => a + b, 0);
		const remaining = TOTAL_TABLE_WIDTH_DXA - base * floors.length;
		const widths = extras.map(extra =>
			extraSum > 0
				? Math.round(base + (extra / extraSum) * remaining)
				: Math.round(base + remaining / floors.length),
		);
		widths[widths.length - 1] +=
			TOTAL_TABLE_WIDTH_DXA - widths.reduce((a, b) => a + b, 0);
		return widths;
	}
	const sum = weights.reduce((a, b) => a + b, 0);
	const widths = floors.map((floor, index) =>
		Math.round(floor + available * (weights[index] / sum)),
	);
	widths[widths.length - 1] +=
		TOTAL_TABLE_WIDTH_DXA - widths.reduce((a, b) => a + b, 0);
	return widths;
}

export function sumSpanWidth(
	columnWidths: number[],
	startCol: number,
	colSpan: number,
): number {
	let total = 0;
	for (let offset = 0; offset < colSpan; offset++) {
		total += columnWidths[startCol + offset] ?? 1000;
	}
	return total;
}

export function computeTableColumnWidthsFromRows(
	headerTexts: string[],
	bodyRows: string[][],
	explicitWidths?: number[],
	mergeGrid?: { header: ResolvedMergeCell[]; body: ResolvedMergeCell[][] },
	fontScale = 1,
): number[] {
	const numCols = headerTexts.length;
	if (numCols === 0) return [];

	if (explicitWidths && explicitWidths.length === numCols) {
		const sum = explicitWidths.reduce((a, b) => a + b, 0);
		const widths = explicitWidths.map(width =>
			Math.round((width / sum) * TOTAL_TABLE_WIDTH_DXA),
		);
		widths[widths.length - 1] +=
			TOTAL_TABLE_WIDTH_DXA - widths.reduce((a, b) => a + b, 0);
		return widths;
	}

	const scale = Math.max(0.5, Math.min(1.5, fontScale));
	const weights: number[] = [];
	const minimumWidths: number[] = [];
	for (let c = 0; c < numCols; c++) {
		const headerCell = mergeGrid?.header[c];
		const headerText =
			!headerCell ||
			(!headerCell.coveredByLeft && headerCell.colSpan === 1)
				? headerTexts[c] || ''
				: '';
		const bodyTexts = bodyRows.map((row, r) => {
			const cellMeta = mergeGrid?.body[r]?.[c];
			if (cellMeta && (cellMeta.coveredByLeft || cellMeta.colSpan > 1)) {
				return '';
			}
			const raw = row[c] || '';
			return isMergeSentinel(raw) ? '' : raw;
		});
		const cellTexts = [
			isMergeSentinel(headerText) ? '' : headerText,
			...bodyTexts,
		];
		const measured = cellTexts.map(visibleTextWidth);
		const peak = Math.max(...measured, 1);
		const mean = measured.reduce((a, b) => a + b, 0) / measured.length;
		weights.push(Math.sqrt(peak * Math.max(mean, 1)));
		const longestToken = Math.max(
			...cellTexts.flatMap(text =>
				text
					.replace(/<br\s*\/?\s*>/gi, ' ')
					.replace(/<[^>]+>/g, '')
					.replace(/[*_`]/g, match => (match === '_' ? match : ''))
					.split(/\s+/u)
					.map(visibleTextWidth),
			),
			0,
		);
		const longestCodeToken = Math.max(
			...cellTexts.flatMap(text =>
				[...text.matchAll(/`([^`]+)`/g)].flatMap(match =>
					match[1]
						.split(/\s+/u)
						.map(token => Array.from(token).length),
				),
			),
			0,
		);
		minimumWidths.push(
			Math.ceil(
				Math.max(
					longestToken * 135 * scale,
					longestCodeToken * TABLE_CODE_CHARACTER_WIDTH_DXA * scale,
				) +
					2 * TABLE_CELL_HORIZONTAL_MARGIN_DXA,
			),
		);
	}
	return normalizeWidths(weights, minimumWidths);
}

export function fontScaleFromPoints(fontPt: number): number {
	return fontPt / DEFAULT_TABLE_FONT_PT;
}
