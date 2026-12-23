import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JSDOM } from 'jsdom';

import { buildReport } from '@/app/builder';
import {
	NUMBERED_HEADING_STYLE_IDS,
	STRUCTURAL_HEADING_NO_TOC_STYLE_ID,
	STRUCTURAL_HEADING_STYLE_ID,
} from '@/shared/config';
import { readDocxEntry, unpackDocx } from '@/shared/lib/docx';
import { validateSTO } from '@/shared/lib/sto-validator';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sto-generated-docx-'));
process.once('exit', () =>
	fs.rmSync(tempRoot, { recursive: true, force: true }),
);
const outputDocx = path.join(tempRoot, 'example.docx');
const genericPresetDocx = path.join(tempRoot, 'example-generic-preset.docx');
const unpackedDir = path.join(tempRoot, 'unpacked');
const STYLE_NAME_ASSERTIONS = new Map<string, string>([
	['Normal', '+Абзац с отступом 1-ой строки'],
	[STRUCTURAL_HEADING_STYLE_ID, '+ЗАГОЛОВОК по центру'],
	[STRUCTURAL_HEADING_NO_TOC_STYLE_ID, '+ЗаголРеферСодерж'],
	['FigureCaption', '+№ - Название рисунка'],
	['TableCaption', '+№ - Название таблицы'],
	['TableText', '+Текст в таблице'],
	['TitlePageText', '+Тит_Абзац по центру'],
	['TOC1', '+Оглавление 1'],
	['TOC2', '+Оглавление 2'],
	['TOC3', '+Оглавление 3'],
	['TOC4', '+Оглавление 4'],
]);

STYLE_NAME_ASSERTIONS.set(NUMBERED_HEADING_STYLE_IDS[0], '+Заголовок 1 уровня');
STYLE_NAME_ASSERTIONS.set(NUMBERED_HEADING_STYLE_IDS[1], '+Заголовок 2 уровня');
STYLE_NAME_ASSERTIONS.set(NUMBERED_HEADING_STYLE_IDS[2], '+Заголовок 3 уровня');
STYLE_NAME_ASSERTIONS.set(NUMBERED_HEADING_STYLE_IDS[3], '+Заголовок 4 уровня');
STYLE_NAME_ASSERTIONS.set(NUMBERED_HEADING_STYLE_IDS[4], 'heading 5');
STYLE_NAME_ASSERTIONS.set(NUMBERED_HEADING_STYLE_IDS[5], 'heading 6');

function findStyleXml(stylesXml: string, styleId: string): string {
	const match = new RegExp(
		`<w:style\\b(?=[^>]*\\bw:styleId="${styleId}")[\\s\\S]*?<\\/w:style>`,
	).exec(stylesXml);
	assert.ok(match, `Style ${styleId} must exist`);
	return match[0];
}

function getStyleName(styleXml: string): string {
	const match = /<w:name\b[^>]*\bw:val="([^"]+)"/.exec(styleXml);
	assert.ok(match, 'Style must include w:name');
	return match[1];
}

function assertPortableProperties(
	actualXml: string,
	portableXml: string,
	styleId: string,
): void {
	const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
	const dom = new JSDOM(
		`<root xmlns:w="${W}">${actualXml}${portableXml}</root>`,
		{ contentType: 'text/xml' },
	);
	try {
		const [actual, portable] = Array.from(
			dom.window.document.documentElement.children,
		);
		for (const containerName of ['pPr', 'rPr']) {
			const container = Array.from(portable.children).find(
				node => node.localName === containerName,
			);
			if (!container) continue;
			const actualContainer = Array.from(actual.children).find(
				node => node.localName === containerName,
			);
			assert.ok(actualContainer, `${styleId}/${containerName}`);
			for (const property of Array.from(container.children)) {
				// Canonical parents supply inherited bold; the dedicated all-style
				// and native Word tests verify its effective value, not tag presence.
				if (['b', 'bCs'].includes(property.localName)) continue;
				const counterpart: Element | undefined = Array.from(
					actualContainer.children,
				).find(node => node.localName === property.localName);
				assert.ok(
					counterpart,
					`${styleId}/${property.localName} retained`,
				);
				// Numbering IDs are assigned per package; the independent style test
				// resolves their references rather than comparing arbitrary IDs.
				if (property.localName === 'numPr') continue;
				for (const attribute of Array.from(property.attributes)) {
					assert.equal(
						counterpart.getAttributeNS(
							attribute.namespaceURI,
							attribute.localName,
						),
						attribute.value,
						`${styleId}/${property.localName}/${attribute.localName}`,
					);
				}
			}
		}
	} finally {
		dom.window.close();
	}
}

function assertDefaultDotmStyleNames(): void {
	const defaultStylesXml = readDocxEntry(outputDocx, 'word/styles.xml');
	const genericStylesXml = readDocxEntry(
		genericPresetDocx,
		'word/styles.xml',
	);

	for (const [styleId, expectedName] of STYLE_NAME_ASSERTIONS) {
		const defaultStyleXml = findStyleXml(defaultStylesXml, styleId);
		const genericStyleXml = findStyleXml(genericStylesXml, styleId);
		assert.equal(getStyleName(defaultStyleXml), expectedName);
		assertPortableProperties(defaultStyleXml, genericStyleXml, styleId);
	}
}

function assertDefaultDotmStyleProperties(): void {
	const stylesXml = readDocxEntry(outputDocx, 'word/styles.xml');
	const expectedProperties = new Map<string, RegExp[]>([
		[
			'StoHeading1',
			[
				/<w:keepNext\b/,
				/<w:keepLines\b/,
				/<w:numPr\b/,
				/<w:spacing\b(?=[^>]*w:before="0")(?=[^>]*w:after="120")(?=[^>]*w:line="360")/,
				/<w:ind\b(?=[^>]*w:firstLine="709")/,
			],
		],
		[
			STRUCTURAL_HEADING_STYLE_ID,
			[
				/<w:spacing\b(?=[^>]*w:before="0")(?=[^>]*w:after="120")(?=[^>]*w:line="360")/,
				/<w:pageBreakBefore\b/,
			],
		],
		[
			STRUCTURAL_HEADING_NO_TOC_STYLE_ID,
			[
				/<w:spacing\b(?=[^>]*w:before="0")(?=[^>]*w:after="240")(?=[^>]*w:line="240")/,
				/<w:pageBreakBefore\b/,
			],
		],
		[
			'TitlePageText',
			[
				/<w:spacing\b(?=[^>]*w:before="0")(?=[^>]*w:after="0")(?=[^>]*w:line="240")/,
				/<w:sz\b(?=[^>]*w:val="28")/,
			],
		],
		['TOC1', [/<w:jc\b(?=[^>]*w:val="left")/]],
		['FigureCaption', [/<w:keepLines\b/]],
		['TableCaption', [/<w:keepNext\b/, /<w:keepLines\b/]],
	]);

	for (const [styleId, patterns] of expectedProperties) {
		const styleXml = findStyleXml(stylesXml, styleId);
		for (const pattern of patterns) {
			assert.match(styleXml, pattern, `${styleId} is missing ${pattern}`);
		}
	}
}

function assertMathBinaryOperatorRepeat(docxPath: string): void {
	const xml = readDocxEntry(docxPath, 'word/settings.xml');
	assert.doesNotMatch(xml, /<undefined\b/);
	const settings = new JSDOM(xml, { contentType: 'text/xml' }).window.document
		.documentElement;
	const mathProperties = [...settings.children].filter(
		child => child.tagName === 'm:mathPr',
	);
	assert.equal(mathProperties.length, 1, 'Document needs one mathPr setting');
	const breakSettings = [...mathProperties[0].children].filter(
		child => child.tagName === 'm:brkBin',
	);
	assert.equal(breakSettings.length, 1, 'mathPr needs one brkBin setting');
	assert.equal(breakSettings[0].getAttribute('m:val'), 'repeat');
	const subtractionSettings = [...mathProperties[0].children].filter(
		child => child.tagName === 'm:brkBinSub',
	);
	assert.equal(subtractionSettings.length, 1);
	assert.equal(subtractionSettings[0].getAttribute('m:val'), '--');
}

async function main(): Promise<void> {
	fs.rmSync(tempRoot, { recursive: true, force: true });
	fs.mkdirSync(tempRoot, { recursive: true });

	await buildReport('example', outputDocx);
	await buildReport('example', genericPresetDocx, {
		stylePreset: 'default',
	});
	assertMathBinaryOperatorRepeat(outputDocx);
	assertMathBinaryOperatorRepeat(genericPresetDocx);
	assertDefaultDotmStyleNames();
	assertDefaultDotmStyleProperties();
	unpackDocx(outputDocx, unpackedDir);

	const failed = validateSTO(unpackedDir).filter(result => !result.passed);
	assert.deepEqual(
		failed.map(result => `${result.check}: ${result.error ?? 'failed'}`),
		[],
	);

	console.log('Generated DOCX validation test passed.');
}

main().catch(error => {
	console.error(error instanceof Error ? error.message : error);
	process.exit(1);
});
