import { isMergeableValue } from './table-merge';

export interface TableMergeCandidate {
	kind: 'repeated-columns' | 'composite-stub';
	columns: number[];
	exampleGroups: string[];
}

function extractCompositeGroupKey(cellText: string): string | null {
	const trimmed = cellText.trim();
	// Matches patterns like "(16, 512)" or "$t_{\stoabbr{cu}}$ (16, 512), мкс"
	const tupleMatch = trimmed.match(/\(([^(),;]+),\s*[^(),;]+\)/);
	if (tupleMatch) {
		const prefix = trimmed.slice(0, tupleMatch.index).trim();
		const first = tupleMatch[1].trim();
		return prefix ? `${prefix} (${first}, ...)` : `(${first}, ...)`;
	}
	return null;
}

/**
 * Conservatively identifies flat tables where GOST vertical grouping could
 * remove visually noisy consecutive repetitions in left stub/parameter columns.
 */
export function detectTableMergeCandidates(
	headers: string[],
	bodyRows: string[][],
): TableMergeCandidate | null {
	const numCols = headers.length;
	if (numCols < 3 || bodyRows.length < 4) return null;

	// Check left grouping columns (at most first 2 columns, never the final data column).
	const maxCandidateCol = Math.min(2, numCols - 2);
	const repeatedCols: number[] = [];
	const exampleGroups: string[] = [];

	for (let c = 0; c < maxCandidateCol; c++) {
		let runsOfTwoOrMore = 0;
		const seenGroups = new Set<string>();
		let runStart = 0;
		while (runStart < bodyRows.length) {
			const val = (bodyRows[runStart][c] ?? '').trim();
			let runEnd = runStart + 1;
			while (
				runEnd < bodyRows.length &&
				(bodyRows[runEnd][c] ?? '').trim() === val
			) {
				runEnd += 1;
			}
			if (runEnd - runStart >= 2 && isMergeableValue(val)) {
				runsOfTwoOrMore += 1;
				seenGroups.add(val);
			}
			runStart = runEnd;
		}
		if (runsOfTwoOrMore >= 2 && seenGroups.size >= 2) {
			repeatedCols.push(c + 1);
			if (exampleGroups.length < 3) {
				exampleGroups.push(...[...seenGroups].slice(0, 3));
			}
		}
	}

	if (repeatedCols.length > 0) {
		return {
			kind: 'repeated-columns',
			columns: repeatedCols,
			exampleGroups: exampleGroups.slice(0, 3),
		};
	}

	// Check column 1 for composite tuple labels like "(16, 512), (16, 1024), (16, 2048)".
	let compositeRuns = 0;
	const compositeKeys = new Set<string>();
	let r = 0;
	while (r < bodyRows.length) {
		const key = extractCompositeGroupKey(bodyRows[r][0] ?? '');
		let end = r + 1;
		while (
			key !== null &&
			end < bodyRows.length &&
			extractCompositeGroupKey(bodyRows[end][0] ?? '') === key
		) {
			end += 1;
		}
		if (key !== null && end - r >= 2) {
			compositeRuns += 1;
			compositeKeys.add(key);
		}
		r = end;
	}
	if (compositeRuns >= 2 && compositeKeys.size >= 2) {
		return {
			kind: 'composite-stub',
			columns: [1],
			exampleGroups: [...compositeKeys].slice(0, 3),
		};
	}

	return null;
}
