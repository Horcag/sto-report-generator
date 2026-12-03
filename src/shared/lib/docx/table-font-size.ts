export const DEFAULT_TABLE_FONT_PT = 14;
export const MIN_TABLE_FONT_PT = 10;
export const MAX_TABLE_FONT_PT = 14;

export interface TableFontSizeDirective {
	mode: 'valid' | 'invalid';
	headerPt?: number;
	bodyPt?: number;
	headerHalfPoints?: number;
	bodyHalfPoints?: number;
	raw: string;
	error?: string;
}

export interface ResolvedTableFontSizes {
	headerPt: number;
	bodyPt: number;
	headerHalfPoints?: number;
	bodyHalfPoints?: number;
}

const FONT_SIZE_DIRECTIVE_PATTERN =
	/<!--\s*(?:font-size|table-font)\s*:\s*([^>]*?)\s*-->/i;

function parsePointValue(raw: string): number | null {
	const cleaned = raw
		.trim()
		.replace(/\s*(?:pt|пт)\s*$/iu, '')
		.replace(',', '.');
	if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return null;
	const value = Number.parseFloat(cleaned);
	if (!Number.isFinite(value)) return null;
	// OOXML w:sz uses integer half-points (e.g., 11.5 pt -> 23).
	if (Math.abs(value * 2 - Math.round(value * 2)) > 1e-6) return null;
	if (value < MIN_TABLE_FONT_PT || value > MAX_TABLE_FONT_PT) return null;
	return value;
}

/**
 * Parses `<!-- font-size: ... -->` table directives:
 * - `<!-- font-size: 12 -->` (header + body)
 * - `<!-- font-size: header=12 -->` (header only)
 * - `<!-- font-size: body=12 -->` (body only)
 * - `<!-- font-size: 12, header=11 -->` or `<!-- font-size: body=12, header=11 -->`
 */
export function parseTableFontSizeDirective(
	rawHtml: string,
): TableFontSizeDirective | undefined {
	const match = rawHtml.match(FONT_SIZE_DIRECTIVE_PATTERN);
	if (!match) return undefined;
	const raw = match[0];
	const parts = match[1]
		.split(/[,;]+/)
		.map(part => part.trim())
		.filter(Boolean);
	if (parts.length === 0) {
		return {
			mode: 'invalid',
			raw,
			error: `Empty table font-size directive "${raw}". Use e.g. <!-- font-size: 12 --> or <!-- font-size: header=12 --> (${MIN_TABLE_FONT_PT}–${MAX_TABLE_FONT_PT} pt).`,
		};
	}

	let headerPt: number | undefined;
	let bodyPt: number | undefined;
	for (const part of parts) {
		const kv = part.match(/^(header|body|all)\s*=\s*(.+)$/i);
		if (kv) {
			const key = kv[1].toLowerCase();
			const parsed = parsePointValue(kv[2]);
			if (parsed === null) {
				return {
					mode: 'invalid',
					raw,
					error: `Invalid table font size "${part}" in "${raw}". Allowed STO range is ${MIN_TABLE_FONT_PT}–${MAX_TABLE_FONT_PT} pt (step 0.5 pt).`,
				};
			}
			if (key === 'header') headerPt = parsed;
			else if (key === 'body') bodyPt = parsed;
			else {
				headerPt = parsed;
				bodyPt = parsed;
			}
		} else {
			const parsed = parsePointValue(part);
			if (parsed === null) {
				return {
					mode: 'invalid',
					raw,
					error: `Invalid table font size "${part}" in "${raw}". Allowed STO range is ${MIN_TABLE_FONT_PT}–${MAX_TABLE_FONT_PT} pt (step 0.5 pt).`,
				};
			}
			headerPt ??= parsed;
			bodyPt ??= parsed;
		}
	}

	if (headerPt === undefined && bodyPt === undefined) {
		return {
			mode: 'invalid',
			raw,
			error: `Invalid table font-size directive "${raw}".`,
		};
	}

	return {
		mode: 'valid',
		headerPt,
		bodyPt,
		headerHalfPoints:
			headerPt !== undefined ? Math.round(headerPt * 2) : undefined,
		bodyHalfPoints:
			bodyPt !== undefined ? Math.round(bodyPt * 2) : undefined,
		raw,
	};
}

export function resolveTableFontSizes(
	directive?: TableFontSizeDirective,
): ResolvedTableFontSizes {
	if (!directive || directive.mode !== 'valid') {
		return {
			headerPt: DEFAULT_TABLE_FONT_PT,
			bodyPt: DEFAULT_TABLE_FONT_PT,
		};
	}
	return {
		headerPt: directive.headerPt ?? DEFAULT_TABLE_FONT_PT,
		bodyPt: directive.bodyPt ?? DEFAULT_TABLE_FONT_PT,
		headerHalfPoints: directive.headerHalfPoints,
		bodyHalfPoints: directive.bodyHalfPoints,
	};
}
