import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
import { Document, Packer, Paragraph } from 'docx';
import { JSDOM } from 'jsdom';

import { convertLatex2Math } from '../../src/shared/lib/math';

export async function testUprightIdentifierConversion(): Promise<void> {
	const cases = [
		String.raw`\mathrm{op}(\stomat{A})`,
		String.raw`8N\varepsilon_{\mathrm{double}}`,
		String.raw`N \bmod T`,
		String.raw`\det(\stomat{A})`,
	];
	const docx = await Packer.toBuffer(
		new Document({
			sections: [
				{
					children: cases.map(
						latex =>
							new Paragraph({
								children: [convertLatex2Math(latex)],
							}),
					),
				},
			],
		}),
	);
	const xml = new AdmZip(docx)
		.getEntry('word/document.xml')
		?.getData()
		.toString('utf8');
	assert.ok(xml);
	const math = [
		...new JSDOM(xml, {
			contentType: 'text/xml',
		}).window.document.getElementsByTagName('m:oMath'),
	];
	assert.equal(math.length, cases.length);
	const runs = (element: Element) => [...element.getElementsByTagName('m:r')];
	const text = (element: Element) =>
		element.getElementsByTagName('m:t')[0]?.textContent ?? '';

	const opRun = runs(math[0]).find(run => text(run) === 'op');
	assert.ok(
		opRun,
		'multi-character \\mathrm{op} should be preserved as a run',
	);
	assert.equal(opRun.getElementsByTagName('m:nor').length, 1);

	const doubleRun = runs(math[1]).find(run => text(run) === 'double');
	assert.ok(
		doubleRun,
		'multi-character \\mathrm{double} in subscript should stay upright',
	);
	assert.equal(doubleRun.getElementsByTagName('m:nor').length, 1);

	const modRun = runs(math[2]).find(run => text(run).includes('mod'));
	assert.ok(modRun, '\\bmod should be preserved as a separate upright run');
	assert.equal(modRun.getElementsByTagName('m:nor').length, 1);
	assert.equal(text(modRun), '\u00a0mod\u00a0');

	const detRun = runs(math[3]).find(run => text(run) === 'det');
	assert.ok(detRun, '\\det should stay upright');
	assert.equal(detRun.getElementsByTagName('m:nor').length, 1);
}
