import {
	detectTableMergeCandidates,
	parseTableMergeDirective,
	resolveTableMergeGrid,
	TableMergeDirective,
} from '../docx';
import type { SourcePreflightIssue } from './types';
import { issue } from './utils';

const MAX_SAFE_VERTICAL_SPAN = 14;

/**
 * Finds an optional `<!-- merge: ... -->` directive immediately preceding a
 * Markdown table (allowing blank lines, `<!-- widths: ... -->`, and the
 * `Таблица N – ...` caption between the directive and the header row).
 */
export function findPrecedingTableMergeDirective(
	lines: string[],
	headerLineIndex: number,
): { directive: TableMergeDirective; line: number } | undefined {
	for (let idx = headerLineIndex - 1; idx >= 0; idx--) {
		const trimmed = lines[idx].trim();
		if (!trimmed) continue;
		const parsed = parseTableMergeDirective(trimmed);
		if (parsed) return { directive: parsed, line: idx + 1 };
		if (/^<!--\s*(?:widths|font-size|table-font)\s*:/i.test(trimmed))
			continue;
		if (/^(?:Таблица|Продолжение таблицы)\s+/i.test(trimmed)) continue;
		break;
	}
	return undefined;
}

export function validateTableMerges(
	file: string,
	lines: string[],
	headerLineIndex: number,
	headers: string[],
	bodyRows: string[][],
	issues: SourcePreflightIssue[],
): void {
	const found = findPrecedingTableMergeDirective(lines, headerLineIndex);
	const resolved = resolveTableMergeGrid(headers, bodyRows, found?.directive);

	for (const err of resolved.errors) {
		const line =
			err.rowIndex === -2
				? (found?.line ?? headerLineIndex + 1)
				: err.rowIndex === -1
					? headerLineIndex + 1
					: headerLineIndex + 3 + err.rowIndex;
		issues.push(issue(err.code, err.message, file, line, 'error'));
	}

	if (resolved.maxVerticalSpan > MAX_SAFE_VERTICAL_SPAN) {
		issues.push(
			issue(
				'table-merge-long-vertical-span',
				`Table has a ${resolved.maxVerticalSpan}-row vertically merged cell. Under GOST 7.32-2017, long merged spans break awkwardly across page boundaries; keep vertical groups compact or split the table.`,
				file,
				headerLineIndex + 1,
				'warning',
			),
		);
	}

	// Offer a non-blocking GOST grouping hint when the table has repeated
	// grouping keys and neither enables nor opts out of merging.
	if (!found && !resolved.hasAnyMerge && resolved.errors.length === 0) {
		const candidate = detectTableMergeCandidates(headers, bodyRows);
		if (candidate?.kind === 'repeated-columns') {
			const cols = candidate.columns.join(',');
			issues.push(
				issue(
					'table-merge-candidate',
					`Repeated grouping values detected in column(s) ${cols} (${candidate.exampleGroups.join(', ')}). Consider GOST vertical cell merging with <!-- merge: cols=${cols} --> (or <!-- merge: off --> to silence).`,
					file,
					headerLineIndex + 1,
					'hint',
				),
			);
		} else if (candidate?.kind === 'composite-stub') {
			issues.push(
				issue(
					'table-merge-candidate',
					`Column 1 repeats composite parameter groups (${candidate.exampleGroups.join(', ')}). Consider splitting into separate grouping columns with <!-- merge: cols=1 --> or ^^ / << per GOST 7.32-2017 (or <!-- merge: off --> to silence).`,
					file,
					headerLineIndex + 1,
					'hint',
				),
			);
		}
	}
}
