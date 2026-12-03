import type { TestHarness } from './structure_reference_tests';

export function runBibliographySpecialTypeTests({
	validFiles,
	expectIssue,
	expectNoIssue,
}: Pick<TestHarness, 'validFiles' | 'expectIssue' | 'expectNoIssue'>): void {
	for (const [type, fields] of Object.entries({
		patent: 'title = {Устройство}, country = {RU}, author = {Иванов, И. И.}, year = {2020}',
		phdthesis:
			'title = {Исследование}, author = {Иванов, И. И.}, type = {дис. канд. наук}, address = {Самара}, year = {2020}, pages = {100}',
		standard: 'title = {Правила оформления}, year = {2020}',
		inonline:
			'title = {Раздел сайта}, year = {2020}, url = {https://example.org}, urldate = {2024-01-01}',
	})) {
		expectIssue(
			`bibliography-${type}-required-field`,
			validFiles({
				'03_intro.md': `Использован источник [@special].\n`,
				'references.bib': `@${type}{special,\n  ${fields.replaceAll(/, (?=[a-z]+ =)/g, ',\n  ')}\n}\n`,
			}),
			'bibliography-required-field-missing',
		);
	}
	const completeSpecialBibliography = validFiles({
		'03_intro.md': 'Источники: [@patent; @thesis; @standard; @sitePart].\n',
		'references.bib': `@patent{patent,
  title = {Устройство},
  number = {123456},
  country = {RU},
  holder = {Университет},
  year = {2020}
}
@phdthesis{thesis,
  title = {Исследование},
  author = {Иванов, И. И.},
  type = {дис. канд. наук},
  school = {Университет},
  location = {Самара},
  year = {2020},
  numpages = {100}
}
@standard{standard,
  number = {ГОСТ Р 123-2020},
  title = {Правила оформления},
  year = {2020}
}
@inonline{sitePart,
  title = {Раздел сайта},
  website = {Университет},
  year = {2020},
  url = {https://example.org},
  urldate = {2024-01-01}
}
`,
	});
	expectNoIssue(
		'bibliography-special-complete-fields',
		completeSpecialBibliography,
		'bibliography-required-field-missing',
	);
	expectNoIssue(
		'bibliography-special-supported-types',
		completeSpecialBibliography,
		'bibliography-unsupported-type',
	);
	expectIssue(
		'bibliography-unsupported-type',
		validFiles({
			'03_intro.md': 'Использован источник [@program].\n',
			'references.bib': '@software{program, title = {Программа}}\n',
		}),
		'bibliography-unsupported-type',
	);
}
