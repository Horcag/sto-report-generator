const NON_SECTION_STRUCTURAL_HEADINGS = new Set([
	'РЕФЕРАТ',
	'СОДЕРЖАНИЕ',
	'ВВЕДЕНИЕ',
	'ОПРЕДЕЛЕНИЯ, ОБОЗНАЧЕНИЯ И СОКРАЩЕНИЯ',
	'ВЫВОДЫ',
	'ЗАКЛЮЧЕНИЕ',
	'СПИСОК ИСПОЛЬЗОВАННЫХ ИСТОЧНИКОВ',
]);

/** Parses an explicit `<!-- section: N -->` directive if present. */
export function resolveSectionDirective(rawHtml: string): number | undefined {
	const match = /^<!--\s*section\s*:\s*(\d+)\s*-->$/i.exec(rawHtml.trim());
	if (!match) {
		return undefined;
	}
	const parsed = Number(match[1]);
	return Number.isInteger(parsed) && parsed >= 1 ? parsed : undefined;
}

/** Returns true when a structural heading starts a numbered content section (e.g. ЗАДАНИЕ). */
export function isContentStructuralHeading(title: string): boolean {
	const upper = title.trim().toUpperCase();
	if (!upper || /^ПРИЛОЖЕНИЕ(?:\s|$)/.test(upper)) {
		return false;
	}
	return !NON_SECTION_STRUCTURAL_HEADINGS.has(upper);
}

/** Resolves the active section number after a level-1 Markdown heading. */
export function resolveMarkdownHeadingSection(
	headingText: string,
	currentSection: number | undefined,
): number {
	const explicit = /^(\d+)\s+\S/.exec(headingText.trim());
	return explicit ? Number(explicit[1]) : (currentSection ?? 0) + 1;
}
