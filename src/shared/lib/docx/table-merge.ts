export const HMERGE_TOKEN = '<<';
export const VMERGE_TOKEN = '^^';

export type TableMergeMode = 'cols' | 'off' | 'invalid';

export interface TableMergeDirective {
	mode: TableMergeMode;
	/** 1-based column indices for automatic hierarchical vertical merging. */
	columns: number[];
	raw: string;
}

export type VerticalMergeState = 'none' | 'restart' | 'continue';

export interface ResolvedMergeCell {
	colIndex: number;
	colSpan: number;
	rowSpan: number;
	coveredByLeft: boolean;
	vMerge: VerticalMergeState;
}

export interface TableMergeIssue {
	code:
		| 'table-merge-invalid-directive'
		| 'table-merge-orphan-hmerge'
		| 'table-merge-orphan-vmerge'
		| 'table-merge-span-mismatch';
	/** 0-based row index (-1 for header row, -2 for directive). */
	rowIndex: number;
	/** 0-based column index. */
	colIndex: number;
	message: string;
}

export interface ResolvedTableMergeGrid {
	header: ResolvedMergeCell[];
	body: ResolvedMergeCell[][];
	errors: TableMergeIssue[];
	maxVerticalSpan: number;
	hasAnyMerge: boolean;
}

const MERGE_DIRECTIVE_PATTERN = /<!--\s*merge\s*:\s*([^>]*?)\s*-->/i;
const PLACEHOLDER_CELL = /^(?:–|—|-|н\/д\*?)$/iu;
const TABLE_NOTE_PREFIX = /^Примечани(?:е|я)(?:\s|$)/u;

export function isMergeSentinel(text: string): boolean {
	const trimmed = text.trim();
	return trimmed === HMERGE_TOKEN || trimmed === VMERGE_TOKEN;
}

export function parseTableMergeDirective(
	rawHtml: string,
): TableMergeDirective | undefined {
	const match = rawHtml.match(MERGE_DIRECTIVE_PATTERN);
	if (!match) return undefined;
	const value = match[1].trim();
	if (/^off$/i.test(value)) {
		return { mode: 'off', columns: [], raw: match[0] };
	}
	const colsMatch = value.match(/^cols\s*=\s*([0-9\s,]+)$/i);
	if (colsMatch) {
		const rawParts = colsMatch[1]
			.split(/[,\s]+/)
			.map(part => part.trim())
			.filter(Boolean);
		const parsed = rawParts.map(part => Number.parseInt(part, 10));
		if (
			parsed.length > 0 &&
			parsed.every(col => Number.isInteger(col) && col >= 1)
		) {
			const uniqueSorted = [...new Set(parsed)].sort((a, b) => a - b);
			return { mode: 'cols', columns: uniqueSorted, raw: match[0] };
		}
	}
	return { mode: 'invalid', columns: [], raw: match[0] };
}

function resolveRowHorizontalSpans(
	texts: string[],
	rowIndex: number,
	errors: TableMergeIssue[],
): ResolvedMergeCell[] {
	const cells: ResolvedMergeCell[] = texts.map((_, colIndex) => ({
		colIndex,
		colSpan: 1,
		rowSpan: 1,
		coveredByLeft: false,
		vMerge: 'none',
	}));
	let lastOrigin = -1;
	for (let c = 0; c < texts.length; c++) {
		const trimmed = texts[c].trim();
		if (trimmed === HMERGE_TOKEN) {
			if (lastOrigin < 0) {
				errors.push({
					code: 'table-merge-orphan-hmerge',
					rowIndex,
					colIndex: c,
					message: `Horizontal merge marker "${HMERGE_TOKEN}" has no cell to its left.`,
				});
				lastOrigin = c;
				continue;
			}
			cells[lastOrigin].colSpan += 1;
			cells[c].coveredByLeft = true;
		} else {
			lastOrigin = c;
		}
	}
	return cells;
}

function findVerticalOriginRow(
	body: ResolvedMergeCell[][],
	rowIndex: number,
	colIndex: number,
): number {
	let r = rowIndex - 1;
	while (r >= 0 && body[r][colIndex]?.vMerge === 'continue') {
		r -= 1;
	}
	return r;
}

export function isMergeableValue(text: string): boolean {
	const trimmed = text.trim();
	if (!trimmed || isMergeSentinel(trimmed)) return false;
	if (PLACEHOLDER_CELL.test(trimmed)) return false;
	if (TABLE_NOTE_PREFIX.test(trimmed)) return false;
	return true;
}

export function resolveTableMergeGrid(
	headerTexts: string[],
	bodyRows: string[][],
	directive?: TableMergeDirective,
): ResolvedTableMergeGrid {
	const numCols = headerTexts.length;
	const errors: TableMergeIssue[] = [];

	if (directive?.mode === 'invalid') {
		errors.push({
			code: 'table-merge-invalid-directive',
			rowIndex: -2,
			colIndex: 0,
			message: `Invalid table merge directive "${directive.raw}". Use "<!-- merge: cols=1,2 -->" or "<!-- merge: off -->".`,
		});
	} else if (directive?.mode === 'cols') {
		for (const col of directive.columns) {
			if (col < 1 || col > numCols) {
				errors.push({
					code: 'table-merge-invalid-directive',
					rowIndex: -2,
					colIndex: col - 1,
					message: `Table merge column ${col} is out of range for a ${numCols}-column table.`,
				});
			}
		}
	}

	// Header supports horizontal spans (<<), never vertical merge markers (^^).
	for (let c = 0; c < numCols; c++) {
		if (headerTexts[c].trim() === VMERGE_TOKEN) {
			errors.push({
				code: 'table-merge-orphan-vmerge',
				rowIndex: -1,
				colIndex: c,
				message: `Vertical merge marker "${VMERGE_TOKEN}" cannot be used in the table header row.`,
			});
		}
	}
	const header = resolveRowHorizontalSpans(headerTexts, -1, errors);

	// Step 1: Resolve horizontal spans (<<) in every body row.
	const body: ResolvedMergeCell[][] = bodyRows.map((row, rowIndex) =>
		resolveRowHorizontalSpans(row, rowIndex, errors),
	);

	// Step 2: Resolve explicit vertical merge markers (^^) in body rows.
	for (let r = 0; r < body.length; r++) {
		for (let c = 0; c < body[r].length; c++) {
			const cell = body[r][c];
			if (cell.coveredByLeft) continue;
			if (bodyRows[r][c].trim() !== VMERGE_TOKEN) continue;
			if (r === 0) {
				errors.push({
					code: 'table-merge-orphan-vmerge',
					rowIndex: r,
					colIndex: c,
					message: `Vertical merge marker "${VMERGE_TOKEN}" in the first data row has no cell above it.`,
				});
				continue;
			}
			const above = body[r - 1][c];
			if (
				!above ||
				above.coveredByLeft ||
				above.colSpan !== cell.colSpan
			) {
				errors.push({
					code: 'table-merge-span-mismatch',
					rowIndex: r,
					colIndex: c,
					message: `Vertical merge marker "${VMERGE_TOKEN}" in column ${c + 1} does not match the horizontal span of the cell above it.`,
				});
				continue;
			}
			const originRow = findVerticalOriginRow(body, r, c);
			if (originRow >= 0) {
				body[originRow][c].vMerge = 'restart';
				body[originRow][c].rowSpan += 1;
				cell.vMerge = 'continue';
			}
		}
	}

	// Step 3: Resolve automatic hierarchical vertical merges from <!-- merge: cols=... -->.
	if (directive?.mode === 'cols') {
		const validCols = directive.columns
			.map(col => col - 1)
			.filter(col => col >= 0 && col < numCols);
		const trackedMergeCols = new Set<number>(validCols);

		for (const c of validCols) {
			for (let r = 1; r < body.length; r++) {
				const curr = body[r][c];
				const prev = body[r - 1][c];
				if (!curr || !prev) continue;
				if (curr.coveredByLeft || prev.coveredByLeft) continue;
				if (curr.vMerge === 'continue') continue;
				if (curr.colSpan !== prev.colSpan) continue;

				const currText = bodyRows[r][c] ?? '';
				const prevOriginRow = findVerticalOriginRow(body, r, c);
				const prevOriginText =
					prevOriginRow >= 0
						? (bodyRows[prevOriginRow][c] ?? '')
						: '';
				if (
					!isMergeableValue(currText) ||
					!isMergeableValue(prevOriginText)
				) {
					continue;
				}
				if (currText.trim() !== prevOriginText.trim()) continue;

				// GOST hierarchical rule: do not merge across a group boundary
				// of any earlier grouping column that also participates in merges.
				let crossesEarlierGroup = false;
				for (let earlier = 0; earlier < c; earlier++) {
					const earlierCurr = body[r][earlier];
					const earlierPrev = body[r - 1][earlier];
					if (!earlierCurr || !earlierPrev) continue;
					if (earlierCurr.coveredByLeft) continue;
					const participates =
						trackedMergeCols.has(earlier) ||
						earlierCurr.vMerge !== 'none' ||
						earlierPrev.vMerge !== 'none';
					if (participates && earlierCurr.vMerge !== 'continue') {
						crossesEarlierGroup = true;
						break;
					}
				}
				if (crossesEarlierGroup) continue;

				if (prevOriginRow >= 0) {
					body[prevOriginRow][c].vMerge = 'restart';
					body[prevOriginRow][c].rowSpan += 1;
					curr.vMerge = 'continue';
				}
			}
		}
	}

	let maxVerticalSpan = 1;
	let hasAnyMerge = header.some(cell => cell.colSpan > 1);
	for (const row of body) {
		for (const cell of row) {
			if (cell.rowSpan > maxVerticalSpan) maxVerticalSpan = cell.rowSpan;
			if (cell.colSpan > 1 || cell.vMerge !== 'none') hasAnyMerge = true;
		}
	}

	return { header, body, errors, maxVerticalSpan, hasAnyMerge };
}
