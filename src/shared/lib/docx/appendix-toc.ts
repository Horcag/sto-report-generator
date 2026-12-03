import AdmZip from 'adm-zip';
import { JSDOM } from 'jsdom';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const APPENDIX_TOC_STYLE = ',AppendixHeading,1';

function useNamedTocStyles(
	instruction: string,
	styles: ReadonlyMap<string | null, Element>,
	builtInMappings: readonly string[],
): string {
	// Word's \o also selects custom outline headings. Choose the supported
	// styles by name so a navigable appendix enters the TOC only via \f.
	return instruction
		.replace(/ \\o "1-4"/u, '')
		.replace(/\\t "([^"]+)"/u, (_, mappings: string) => {
			const namedMappings = mappings
				.split(',')
				.map((part, index) =>
					index % 2 === 0
						? (styles
								.get(part)
								?.getElementsByTagNameNS(W, 'name')[0]
								?.getAttributeNS(W, 'val') ?? part)
						: part,
				)
				.join(',');
			return (
				'\\t "' + [namedMappings, ...builtInMappings].join(',') + '"'
			);
		});
}

function addBuiltInHeadingAliases(
	document: XMLDocument,
	styles: ReadonlyMap<string | null, Element>,
): string[] {
	const mappings: string[] = [];
	for (let level = 1; level <= 4; level++) {
		const style = styles.get('Heading' + level);
		const name = style?.getElementsByTagNameNS(W, 'name')[0];
		if (!style || !name) {
			throw new Error(
				'Missing built-in Heading ' +
					level +
					' style for the table of contents.',
			);
		}
		const alias = 'STO Built-in Heading ' + level;
		let aliases = style.getElementsByTagNameNS(W, 'aliases')[0];
		if (!aliases) {
			aliases = document.createElementNS(W, 'w:aliases');
			style.insertBefore(aliases, name.nextSibling);
		}
		const names = (aliases.getAttributeNS(W, 'val') ?? '')
			.split(',')
			.filter(Boolean);
		if (!names.includes(alias)) {
			aliases.setAttributeNS(W, 'w:val', [...names, alias].join(','));
		}
		mappings.push(alias + ',' + level);
	}
	return mappings;
}

/** Use the heading to seed docx's cache and the TC field for Word updates. */
export function finalizeAppendixToc(buffer: Buffer): Buffer {
	const archive = new AdmZip(buffer);
	const entry = archive.getEntry('word/document.xml');
	const xml = entry?.getData().toString('utf8');
	if (!entry || !xml?.includes(APPENDIX_TOC_STYLE)) return buffer;

	const dom = new JSDOM(xml, { contentType: 'text/xml' });
	try {
		const document = dom.window.document;
		const appendixBookmarks = new Set(
			Array.from(document.getElementsByTagNameNS(W, 'body')[0].children)
				.filter(
					paragraph =>
						paragraph.localName === 'p' &&
						paragraph
							.getElementsByTagNameNS(W, 'pStyle')[0]
							?.getAttributeNS(W, 'val') === 'AppendixHeading',
				)
				.flatMap(paragraph =>
					Array.from(
						paragraph.getElementsByTagNameNS(W, 'bookmarkStart'),
						bookmark => bookmark.getAttributeNS(W, 'name'),
					),
				),
		);
		const stylesDocument = appendixBookmarks.size
			? new dom.window.DOMParser().parseFromString(
					archive.readAsText('word/styles.xml'),
					'text/xml',
				)
			: undefined;
		const styles = new Map(
			Array.from(
				stylesDocument?.getElementsByTagNameNS(W, 'style') ?? [],
				style => [style.getAttributeNS(W, 'styleId'), style] as const,
			),
		);
		const builtInMappings = stylesDocument
			? addBuiltInHeadingAliases(stylesDocument, styles)
			: [];
		for (const toc of document.getElementsByTagNameNS(W, 'sdtContent')) {
			const instruction = Array.from(
				toc.getElementsByTagNameNS(W, 'instrText'),
			).find(
				node =>
					node.textContent?.startsWith('TOC ') &&
					node.textContent.includes(APPENDIX_TOC_STYLE),
			);
			if (!instruction) continue;
			const refreshInstruction = instruction.textContent!.replace(
				APPENDIX_TOC_STYLE,
				'',
			);
			instruction.textContent = stylesDocument
				? useNamedTocStyles(refreshInstruction, styles, builtInMappings)
				: refreshInstruction;
			for (const link of toc.getElementsByTagNameNS(W, 'hyperlink')) {
				if (!appendixBookmarks.has(link.getAttributeNS(W, 'anchor')))
					continue;
				const title = link.getElementsByTagNameNS(W, 't')[0];
				if (title?.textContent) {
					title.textContent = title.textContent.replace(
						/^(Приложение [А-Я]) /u,
						'$1. ',
					);
				}
			}
		}
		if (stylesDocument) {
			archive.updateFile(
				'word/styles.xml',
				Buffer.from(
					new dom.window.XMLSerializer().serializeToString(
						stylesDocument,
					),
					'utf8',
				),
			);
		}
		archive.updateFile(entry, Buffer.from(dom.serialize(), 'utf8'));
		return archive.toBuffer();
	} finally {
		dom.window.close();
	}
}
