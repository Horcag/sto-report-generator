import assert from 'node:assert/strict';
import path from 'node:path';

import { parseMarkdownToDocx } from '@/features/markdown-parser';

export async function runSectionTemplateParserTests(
	tempRoot: string,
	packAndReadXml: (
		children: Awaited<ReturnType<typeof parseMarkdownToDocx>>,
		outputPath: string,
	) => Promise<{ documentXml: string }>,
	paragraphContaining: (xml: string, text: string) => string,
	getWordText: (xml: string) => string,
): Promise<void> {
	const sectionTemplateElements = await parseMarkdownToDocx(
		String.raw`\sto_structural_heading{ЗАДАНИЕ}

Исходные данные приведены в таблицах @tab:inputs и @tab:pc.

Таблица 1.1 – Исходные данные (@tab:inputs)

| Параметр | Значение |
| :--- | :--- |
| $K$ | 6 |

Таблица 1.2 – Характеристики ПК (@tab:pc)

| Процессор | Модель |
| :--- | :--- |
| CPU | i5 |

\sto_structural_heading{ВВЕДЕНИЕ}

Текст введения.

\sto_structural_heading{ЭКСПЕРИМЕНТАЛЬНЫЕ ИССЛЕДОВАНИЯ}

\sto_subheading{Результаты работы с параметром $Q$}

В таблице @tab:res показаны данные (рисунок @fig:plot).

Таблица 2.1 – Время работы (@tab:res)

| $N$ | $t_s$, с |
| :---: | :---: |
| 100 | 0,10 |

Рисунок 1 – Зависимость (@fig:plot)

\sto_subheading{Выводы}

Итоговый анализ.
`,
		{},
		{ sourceDir: tempRoot },
	);
	const { documentXml: sectionTemplateXml } = await packAndReadXml(
		sectionTemplateElements,
		path.join(tempRoot, 'section-template-test.docx'),
	);
	assert.ok(
		getWordText(
			paragraphContaining(
				sectionTemplateXml,
				'Исходные данные приведены',
			),
		).includes('в таблицах 1.1 и 1.2'),
		'Section-numbered table labels must resolve to 1.1 and 1.2.',
	);
	assert.ok(
		getWordText(
			paragraphContaining(
				sectionTemplateXml,
				'В таблице 2.1 показаны данные',
			),
		).includes('рисунок 1'),
		'Section-numbered table 2.1 and continuous figure 1 must coexist.',
	);
	assert.ok(
		getWordText(
			paragraphContaining(
				sectionTemplateXml,
				'Таблица 1.1 – Исходные данные',
			),
		).startsWith('Таблица 1.1'),
	);
	assert.ok(
		getWordText(
			paragraphContaining(
				sectionTemplateXml,
				'Таблица 2.1 – Время работы',
			),
		).startsWith('Таблица 2.1'),
	);
	const subheadingParagraph = paragraphContaining(
		sectionTemplateXml,
		'Результаты работы с параметром',
	);
	assert.match(subheadingParagraph, /w:pStyle w:val="StoUnnumberedHeading2"/);
	assert.match(subheadingParagraph, /<m:oMath>/);
	assert.doesNotMatch(subheadingParagraph, /<w:numPr>/);
}
