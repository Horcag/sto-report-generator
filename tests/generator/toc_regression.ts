import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { Document, Packer, TableOfContents } from 'docx';

import { buildReport } from '@/app/builder';
import { ReportTableOfContents } from '@/features/markdown-parser/lib/parser/handlers/report-table-of-contents';
import {
	getStoStyles,
	STO_NUMBERING,
	STO_STYLE_PRESET_NAMES,
} from '@/shared/config';
import { readDocxEntry } from '@/shared/lib/docx';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sto-toc-test-'));
process.once('exit', () =>
	fs.rmSync(tempRoot, { recursive: true, force: true }),
);
const tempMd = path.join(tempRoot, 'toc_test.md');
const tempDocx = path.join(tempRoot, 'toc_test.docx');

const testMarkdown = String.raw`---
title: Тест ТОС
---

\sto_structural_heading{РЕФЕРАТ}

\sto_structural_heading{СОДЕРЖАНИЕ}

\sto_structural_heading{ВВЕДЕНИЕ}

# Глава 1

\sto_structural_heading{ЗАКЛЮЧЕНИЕ}

\sto_structural_heading{СПИСОК ИСПОЛЬЗОВАННЫХ ИСТОЧНИКОВ}

\sto_structural_heading{ПРИЛОЖЕНИЕ А}

\sto_structural_heading{ПРИЛОЖЕНИЕ Б. ДОПОЛНЕНИЕ}

\sto_structural_heading{ПРИЛОЖЕНИЕ АНАЛИЗ}

\sto_appendix{В}{Связанный раздел}

# Подраздел приложения

\sto_structural_heading{ПРИЛОЖЕНИЕ Г}

# Унаследованная разметка
`;

function paragraphContaining(
	xml: string,
	text: string,
	styleId?: string,
): string | undefined {
	return xml
		.match(/<w:p\b[\s\S]*?<\/w:p>/g)
		?.find(
			paragraphXml =>
				paragraphXml.includes(`>${text}<`) &&
				(!styleId ||
					paragraphXml.includes(`<w:pStyle w:val="${styleId}"`)),
		);
}

async function main(): Promise<void> {
	console.log('Running TOC Regression Test...\n');
	for (const preset of STO_STYLE_PRESET_NAMES) {
		const archive = new AdmZip(
			await Packer.toBuffer(
				new Document({
					styles: getStoStyles(preset),
					numbering: STO_NUMBERING,
					sections: [{ children: [] }],
				}),
			),
		);
		const styleBlocks =
			archive
				.readAsText('word/styles.xml')
				.match(/<w:style\b[\s\S]*?<\/w:style>/g) ?? [];
		for (let level = 1; level <= 4; level++) {
			const builtin = styleBlocks.filter(xml =>
				xml.includes(`<w:name w:val="toc ${level}"`),
			);
			assert.equal(
				builtin.length,
				1,
				`${preset} has one built-in TOC style per level`,
			);
			if (preset === 'samara-template-2022') {
				assert.ok(builtin[0].includes(`w:styleId="WordTOC${level}"`));
				assert.ok(
					builtin[0].includes(`<w:basedOn w:val="TOC${level}"`),
				);
				assert.match(
					builtin[0],
					/<w:spacing\b(?=[^>]*w:before="0")(?=[^>]*w:after="0")/,
				);
				assert.ok(
					styleBlocks.some(
						xml =>
							xml.includes(`w:styleId="TOC${level}"`) &&
							xml.includes(
								`<w:name w:val="+Оглавление ${level}"`,
							),
					),
				);
			} else assert.ok(builtin[0].includes(`w:styleId="TOC${level}"`));
		}
	}
	const options = {
		hyperlink: true,
		headingStyleRange: '1-4',
		cachedEntries: [
			{ title: 'First entry', level: 1, page: 2, href: 'entry1' },
			{ title: 'Second entry', level: 2, page: 3, href: 'entry2' },
		],
	};
	const tocDocuments = await Promise.all(
		[
			new TableOfContents('', options),
			new ReportTableOfContents(options),
		].map(async toc =>
			new AdmZip(
				await Packer.toBuffer(
					new Document({ sections: [{ children: [toc] }] }),
				),
			).readAsText('word/document.xml'),
		),
	);
	const gallery =
		'<w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj>';
	assert.ok(tocDocuments[1].includes(gallery));
	assert.equal(
		tocDocuments[1].replace(`<w:sdtPr>${gallery}</w:sdtPr>`, '<w:sdtPr/>'),
		tocDocuments[0],
		'gallery metadata preserves all field boundaries, instructions and cached content',
	);
	fs.rmSync(tempRoot, { recursive: true, force: true });
	fs.mkdirSync(tempRoot, { recursive: true });
	fs.writeFileSync(tempMd, testMarkdown, 'utf-8');

	await buildReport(tempMd, tempDocx);
	const currentXml = readDocxEntry(tempDocx, 'word/document.xml');
	const stylesXml = readDocxEntry(tempDocx, 'word/styles.xml');
	for (let level = 1; level <= 4; level++) {
		const builtinStyle = new RegExp(
			`<w:style\\b(?=[^>]*w:styleId="WordTOC${level}")[\\s\\S]*?<\\/w:style>`,
		).exec(stylesXml)?.[0];
		assert.ok(builtinStyle);
		assert.ok(builtinStyle.includes(`<w:name w:val="toc ${level}"`));
		assert.ok(builtinStyle.includes(`<w:basedOn w:val="TOC${level}"`));
		assert.match(
			builtinStyle,
			/<w:spacing\b(?=[^>]*w:before="0")(?=[^>]*w:after="0")/,
		);
	}
	const errors: string[] = [];

	const abstractBlock = paragraphContaining(currentXml, 'Реферат');
	assert.ok(abstractBlock?.includes('w:val="StructuralHeadingNoTOC"'));
	if (abstractBlock?.includes('w:val="StructuralHeading"')) {
		errors.push(
			'РЕФЕРАТ is using StructuralHeading and will incorrectly appear in TOC.',
		);
	}

	const tocHeadingBlock = paragraphContaining(currentXml, 'Содержание');
	assert.ok(tocHeadingBlock?.includes('w:val="StructuralHeadingNoTOC"'));
	assert.match(
		stylesXml,
		/w:styleId="StructuralHeadingNoTOC"><w:name w:val="\+ЗаголРеферСодерж"/,
	);
	const tocInstruction = currentXml.match(
		/<w:instrText[^>]*>TOC [\s\S]*?<\/w:instrText>/,
	)?.[0];
	assert.ok(tocInstruction);
	assert.doesNotMatch(
		tocInstruction,
		/TOCHeading|StructuralHeadingNoTOC|AppendixHeading/,
	);
	assert.match(tocInstruction, /\\f "A"/);
	assert.doesNotMatch(tocInstruction, /\\[ou]\b/);
	assert.match(
		tocInstruction,
		/\\t "\+ЗАГОЛОВОК по центру,1,\+Приложение Заголовок 2,2,\+Заголовок 1 уровня,1,/,
	);
	for (let level = 1; level <= 4; level++) {
		const headingStyle = new RegExp(
			'<w:style\\b(?=[^>]*w:styleId="Heading' +
				level +
				'")[\\s\\S]*?<\\/w:style>',
		).exec(stylesXml)?.[0];
		const alias = 'STO Built-in Heading ' + level;
		assert.ok(
			headingStyle?.includes('<w:name w:val="heading ' + level + '"'),
		);
		assert.ok(headingStyle?.includes('<w:aliases w:val="' + alias + '"'));
		assert.equal(tocInstruction.split(alias + ',' + level).length - 1, 1);
	}
	assert.doesNotMatch(tocInstruction, /STO Built-in Heading [5-9]/);
	const tocContent =
		currentXml.match(/<w:sdtContent>[\s\S]*?<\/w:sdtContent>/)?.[0] ?? '';
	for (const title of [
		'Приложение В. Связанный раздел',
		'Приложение Г. Унаследованная разметка',
	]) {
		assert.equal(tocContent.split('>' + title + '<').length - 1, 1, title);
	}
	assert.match(tocContent, /В\.1 Подраздел приложения/);
	assert.doesNotMatch(tocContent, />Реферат<|>Содержание</);
	if (tocHeadingBlock?.includes('w:val="StructuralHeading"')) {
		errors.push(
			'СОДЕРЖАНИЕ is using StructuralHeading and will incorrectly appear in TOC.',
		);
	}

	// Cached TOC entries repeat heading text before the numbered body paragraph.
	const numberedHeadingBlock = paragraphContaining(
		currentXml,
		'Глава 1',
		'StoHeading1',
	);
	const headingStyle =
		/<w:style\b(?=[^>]*w:styleId="StoHeading1")[\s\S]*?<\/w:style>/.exec(
			stylesXml,
		)?.[0];
	if (
		!numberedHeadingBlock?.includes('<w:pStyle w:val="StoHeading1"') ||
		!headingStyle?.includes('<w:numPr>')
	) {
		errors.push('Markdown heading is missing style-linked Word numbering.');
	}

	for (const heading of [
		'ВВЕДЕНИЕ',
		'ЗАКЛЮЧЕНИЕ',
		'СПИСОК ИСПОЛЬЗОВАННЫХ ИСТОЧНИКОВ',
		'ПРИЛОЖЕНИЕ А',
		'ПРИЛОЖЕНИЕ Б. ДОПОЛНЕНИЕ',
		'ПРИЛОЖЕНИЕ АНАЛИЗ',
	]) {
		if (currentXml.includes(`>${heading}<`)) {
			errors.push(
				`Heading "${heading}" found in ALL CAPS in XML; StructuralHeading style should handle visual caps.`,
			);
		}
	}
	assert.ok(
		paragraphContaining(currentXml, 'Приложение А', 'StructuralHeading'),
		'ПРИЛОЖЕНИЕ А must preserve uppercase appendix designator ("Приложение А") in XML for TOC.',
	);
	assert.equal(
		paragraphContaining(currentXml, 'Приложение а', 'StructuralHeading'),
		undefined,
	);
	assert.ok(
		paragraphContaining(
			currentXml,
			'Приложение Б. дополнение',
			'StructuralHeading',
		),
		'ПРИЛОЖЕНИЕ Б. ДОПОЛНЕНИЕ must preserve uppercase appendix designator ("Приложение Б. дополнение") in XML.',
	);
	assert.equal(
		paragraphContaining(
			currentXml,
			'Приложение б. дополнение',
			'StructuralHeading',
		),
		undefined,
	);
	assert.ok(
		paragraphContaining(
			currentXml,
			'Приложение анализ',
			'StructuralHeading',
		),
		'Non-appendix word after "Приложение " must convert to sentence case ("Приложение анализ").',
	);

	fs.rmSync(tempRoot, { recursive: true, force: true });
	if (errors.length > 0) {
		console.error('\nTOC Regression Test failed:');
		for (const error of errors) {
			console.error(`  - ${error}`);
		}
		process.exit(1);
	}

	console.log('TOC regression test passed.');
}

main().catch(error => {
	console.error(error instanceof Error ? error.message : error);
	process.exit(1);
});
