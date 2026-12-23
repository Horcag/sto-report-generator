import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { buildReport } from '@/app/builder';
import { readDocxEntry } from '@/shared/lib/docx';

const tempRoot = fs.mkdtempSync(
	path.join(os.tmpdir(), 'sto-metadata-author-test-'),
);

const baseFrontMatter = [
	'organizationLines:',
	'  - "Тестовый университет"',
	'department: "Институт информатики и кибернетики"',
	'subdepartment: "Кафедра технической кибернетики"',
	'reportType: "Отчёт по лабораторной работе"',
	'degree: "по дисциплине «Тестовая дисциплина»"',
	'semester: 6',
	'specialtyCode: "01.03.02"',
	'specialtyName: "Прикладная математика и информатика"',
	'profileName: "Искусственный интеллект и компьютерные науки"',
	'groupNumber: "6300 – 010302D"',
	'topicPrefix: "Тема"',
	'topic: "Проверка метаданных"',
	'supervisorRole: "Проверил"',
	'supervisorName: "Петров П. П."',
	'supervisorTitle: "доцент"',
	'city: "Самара"',
	'year: 2026',
];

async function buildAndReadCoreXml(
	name: string,
	extraFrontMatter: string[],
): Promise<string> {
	const mdPath = path.join(tempRoot, `${name}.md`);
	const docxPath = path.join(tempRoot, `${name}.docx`);
	const markdown = [
		'---',
		...baseFrontMatter,
		...extraFrontMatter,
		'---',
		'',
		'Текст отчёта.',
		'',
	].join('\n');
	fs.writeFileSync(mdPath, markdown, 'utf-8');
	await buildReport(mdPath, docxPath);
	return readDocxEntry(docxPath, 'docProps/core.xml');
}

async function main(): Promise<void> {
	fs.rmSync(tempRoot, { recursive: true, force: true });
	fs.mkdirSync(tempRoot, { recursive: true });
	try {
		const namedXml = await buildAndReadCoreXml('named', [
			'studentName: "  Иванов Иван Иванович  "',
		]);
		assert.ok(
			namedXml.includes('<dc:creator>Иванов Иван Иванович</dc:creator>'),
			`Expected trimmed dc:creator, got: ${namedXml}`,
		);
		assert.ok(
			namedXml.includes(
				'<cp:lastModifiedBy>Иванов Иван Иванович</cp:lastModifiedBy>',
			),
			`Expected trimmed cp:lastModifiedBy, got: ${namedXml}`,
		);
		assert.ok(!namedXml.includes('Un-named'));

		for (const [label, extra] of [
			['missing', []],
			['empty', ['studentName: ""']],
			['whitespace', ['studentName: "   "']],
		] as const) {
			const coreXml = await buildAndReadCoreXml(label, [...extra]);
			assert.ok(
				!coreXml.includes('Un-named'),
				`${label}: must not emit default Un-named author`,
			);
			assert.ok(
				!/<dc:creator(?:\s[^>]*)?>[^<]+<\/dc:creator>/.test(coreXml),
				`${label}: must not emit non-empty dc:creator, got: ${coreXml}`,
			);
			assert.ok(
				!/<cp:lastModifiedBy(?:\s[^>]*)?>[^<]+<\/cp:lastModifiedBy>/.test(
					coreXml,
				),
				`${label}: must not emit non-empty cp:lastModifiedBy, got: ${coreXml}`,
			);
		}
		console.log('DOCX metadata author tests passed.');
	} finally {
		fs.rmSync(tempRoot, { recursive: true, force: true });
	}
}

main().catch((error: unknown) => {
	console.error(error);
	process.exitCode = 1;
});
