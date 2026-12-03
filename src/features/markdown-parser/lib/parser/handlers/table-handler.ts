import {
	AlignmentType,
	BorderStyle,
	Paragraph,
	Table,
	TableCell,
	TableLayoutType,
	TableRow,
	VerticalAlign,
	VerticalMergeType,
	WidthType,
} from 'docx';
import { Tokens as MarkedTokens, Token } from 'marked';

import { STO_RULES } from '@/shared/config';
import {
	computeTableColumnWidthsFromRows,
	fontScaleFromPoints,
	ResolvedMergeCell,
	resolveTableFontSizes,
	resolveTableMergeGrid,
	sumSpanWidth,
	TABLE_CELL_HORIZONTAL_MARGIN_DXA,
	TABLE_CELL_VERTICAL_MARGIN_DXA,
	TableFontSizeDirective,
	TableMergeDirective,
	TOTAL_TABLE_WIDTH_DXA,
} from '@/shared/lib/docx';

import { InlineDocxElement } from '../../types';
import type { ParseInlineOptions } from './inline-parser';

export function computeTableColumnWidths(
	token: MarkedTokens.Table,
	explicitWidths?: number[],
	mergeGrid?: { header: ResolvedMergeCell[]; body: ResolvedMergeCell[][] },
	fontScale = 1,
): number[] {
	return computeTableColumnWidthsFromRows(
		token.header.map(cell => cell.text || ''),
		token.rows.map(row => row.map(cell => cell.text || '')),
		explicitWidths,
		mergeGrid,
		fontScale,
	);
}

function getCellAlignment(
	align: string | null,
): (typeof AlignmentType)[keyof typeof AlignmentType] {
	switch (align) {
		case 'center':
			return AlignmentType.CENTER;
		case 'right':
			return AlignmentType.RIGHT;
		case 'left':
		default:
			return AlignmentType.LEFT;
	}
}

/**
 * Handles table tokens and converts them to Docx Tables.
 */
export async function handleTable(
	token: MarkedTokens.Table,
	parseInline: (
		tokens: Token[],
		options?: ParseInlineOptions,
	) => Promise<InlineDocxElement[]>,
	explicitWidths?: number[],
	continuedOnNextSegment = false,
	notes: InlineDocxElement[][] = [],
	mergeDirective?: TableMergeDirective,
	fontSizeDirective?: TableFontSizeDirective,
): Promise<Table> {
	if (fontSizeDirective?.mode === 'invalid') {
		throw new Error(
			fontSizeDirective.error ?? 'Invalid table font-size directive.',
		);
	}
	const fontSizes = resolveTableFontSizes(fontSizeDirective);
	const mergeGrid = resolveTableMergeGrid(
		token.header.map(cell => cell.text || ''),
		token.rows.map(row => row.map(cell => cell.text || '')),
		mergeDirective,
	);
	if (mergeGrid.errors.length > 0) {
		throw new Error(mergeGrid.errors[0].message);
	}
	const columnWidths = computeTableColumnWidths(
		token,
		explicitWidths,
		mergeGrid,
		fontScaleFromPoints(Math.max(fontSizes.headerPt, fontSizes.bodyPt)),
	);

	const headerCells: TableCell[] = [];
	for (let colIdx = 0; colIdx < token.header.length; colIdx++) {
		const meta = mergeGrid.header[colIdx];
		if (meta?.coveredByLeft) continue;
		const colSpan = meta?.colSpan ?? 1;
		const cell = token.header[colIdx];
		const colWidth = sumSpanWidth(columnWidths, colIdx, colSpan);

		headerCells.push(
			new TableCell({
				...(colSpan > 1 ? { columnSpan: colSpan } : {}),
				width: { size: colWidth, type: WidthType.DXA },
				margins: {
					top: TABLE_CELL_VERTICAL_MARGIN_DXA,
					bottom: TABLE_CELL_VERTICAL_MARGIN_DXA,
					left: TABLE_CELL_HORIZONTAL_MARGIN_DXA,
					right: TABLE_CELL_HORIZONTAL_MARGIN_DXA,
				},
				children: [
					new Paragraph({
						style: 'TableText',
						// ГОСТ 7.32-2017, 6.6.6: column headers are centered;
						// Markdown alignment applies only to the data below them.
						alignment: STO_RULES.tables.headerAlignment,
						children: await parseInline(cell.tokens, {
							allowBold: true,
							fontSizeHalfPoints: fontSizes.headerHalfPoints,
						}),
					}),
				],
			}),
		);
	}
	const headerRow = new TableRow({
		children: headerCells,
		tableHeader: true,
		cantSplit: true,
	});

	const rows: TableRow[] = [];
	for (let rowIdx = 0; rowIdx < token.rows.length; rowIdx++) {
		const row = token.rows[rowIdx];
		const rowCells: TableCell[] = [];
		for (let colIdx = 0; colIdx < row.length; colIdx++) {
			const meta = mergeGrid.body[rowIdx]?.[colIdx];
			if (meta?.coveredByLeft) continue;
			const colSpan = meta?.colSpan ?? 1;
			const vMerge = meta?.vMerge ?? 'none';
			const cell = row[colIdx];
			const alignType = getCellAlignment(token.align[colIdx]);
			const colWidth = sumSpanWidth(columnWidths, colIdx, colSpan);
			const isContinue = vMerge === 'continue';

			rowCells.push(
				new TableCell({
					...(colSpan > 1 ? { columnSpan: colSpan } : {}),
					...(vMerge === 'restart'
						? {
								verticalMerge: VerticalMergeType.RESTART,
								verticalAlign: VerticalAlign.CENTER,
							}
						: isContinue
							? { verticalMerge: VerticalMergeType.CONTINUE }
							: {}),
					width: { size: colWidth, type: WidthType.DXA },
					margins: {
						top: TABLE_CELL_VERTICAL_MARGIN_DXA,
						bottom: TABLE_CELL_VERTICAL_MARGIN_DXA,
						left: TABLE_CELL_HORIZONTAL_MARGIN_DXA,
						right: TABLE_CELL_HORIZONTAL_MARGIN_DXA,
					},
					children: [
						new Paragraph({
							style:
								alignType === AlignmentType.CENTER
									? 'TableTextCenter'
									: alignType === AlignmentType.RIGHT
										? 'TableTextRight'
										: 'TableText',
							alignment: alignType,
							children: isContinue
								? []
								: await parseInline(cell.tokens, {
										allowBold: true,
										fontSizeHalfPoints:
											fontSizes.bodyHalfPoints,
									}),
						}),
					],
				}),
			);
		}
		rows.push(
			new TableRow({
				cantSplit: true,
				children: rowCells,
			}),
		);
	}

	for (const note of notes) {
		rows.push(
			new TableRow({
				cantSplit: true,
				children: [
					new TableCell({
						columnSpan: columnWidths.length,
						width: {
							size: TOTAL_TABLE_WIDTH_DXA,
							type: WidthType.DXA,
						},
						margins: {
							top: TABLE_CELL_VERTICAL_MARGIN_DXA,
							bottom: TABLE_CELL_VERTICAL_MARGIN_DXA,
							left: TABLE_CELL_HORIZONTAL_MARGIN_DXA,
							right: TABLE_CELL_HORIZONTAL_MARGIN_DXA,
						},
						children: [
							new Paragraph({
								style: 'TableNote',
								children: note,
							}),
						],
					}),
				],
			}),
		);
	}

	return new Table({
		borders: continuedOnNextSegment
			? { bottom: { style: BorderStyle.NONE, size: 0, color: 'auto' } }
			: undefined,
		width: { size: TOTAL_TABLE_WIDTH_DXA, type: WidthType.DXA },
		layout: TableLayoutType.FIXED,
		columnWidths: columnWidths,
		margins: {
			top: TABLE_CELL_VERTICAL_MARGIN_DXA,
			bottom: TABLE_CELL_VERTICAL_MARGIN_DXA,
			left: TABLE_CELL_HORIZONTAL_MARGIN_DXA,
			right: TABLE_CELL_HORIZONTAL_MARGIN_DXA,
		},
		rows: [headerRow, ...rows],
	});
}
