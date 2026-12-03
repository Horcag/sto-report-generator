import { STO_RULES } from '@/shared/config';

import { stripEquationLabel } from './formula-punctuation-checker';
import { SourcePreflightIssue } from './types';
import { issue, lineNumberAt } from './utils';

const STRUCTURED_COMMANDS = new Set([
	'begin',
	'end',
	'stoabbr',
	'text',
	'mathrm',
	'operatorname',
	'mathbf',
	'stomat',
	'stovec',
	'stotemp',
	'stoelem',
	'boldsymbol',
	'mathbb',
	'mathcal',
	'mathit',
	'mathsf',
	'mathtt',
	'label',
	'ref',
	'eqref',
]);

const BOLD_COMMANDS = new Set(['stomat', 'stovec', 'mathbf', 'boldsymbol']);

const KNOWN_UPRIGHT_TOKENS = new Set([
	...STO_RULES.formulas.uprightAbbreviations,
	...STO_RULES.formulas.uprightFunctions,
]);

function findClosingBrace(source: string, openIndex: number): number {
	let depth = 0;
	for (let index = openIndex; index < source.length; index++) {
		if (source[index] === '\\') {
			index++;
			continue;
		}
		if (source[index] === '{') depth++;
		else if (source[index] === '}') {
			depth--;
			if (depth === 0) return index;
		}
	}
	return -1;
}

function stripCommandGroups(source: string, commands: Set<string>): string {
	let result = '';
	for (let index = 0; index < source.length; index++) {
		if (source[index] === '\\') {
			const match = /^\\([A-Za-z]+)\s*\{/.exec(source.slice(index));
			if (match && commands.has(match[1])) {
				const openIndex = index + match[0].length - 1;
				const closeIndex = findClosingBrace(source, openIndex);
				if (closeIndex !== -1) {
					result += ' ';
					index = closeIndex;
					continue;
				}
			}
		}
		result += source[index];
	}
	return result;
}

function extractBracedSubscripts(source: string): string[] {
	const subscripts: string[] = [];
	for (let index = 0; index < source.length; index++) {
		if (source[index] === '\\') {
			index++;
			continue;
		}
		if (source[index] === '_' && source[index + 1] === '{') {
			const closeIndex = findClosingBrace(source, index + 1);
			if (closeIndex !== -1) {
				subscripts.push(source.slice(index + 2, closeIndex));
				index = closeIndex;
			}
		}
	}
	return subscripts;
}

function stripBracedScripts(source: string): string {
	let result = '';
	for (let index = 0; index < source.length; index++) {
		if (source[index] === '\\') {
			result += source.slice(index, index + 2);
			index++;
			continue;
		}
		if (
			(source[index] === '_' || source[index] === '^') &&
			source[index + 1] === '{'
		) {
			const closeIndex = findClosingBrace(source, index + 1);
			if (closeIndex !== -1) {
				result += ' ';
				index = closeIndex;
				continue;
			}
		}
		result += source[index];
	}
	return result;
}

function isWordSubscript(token: string): boolean {
	if (KNOWN_UPRIGHT_TOKENS.has(token)) return false;
	if (/[А-Яа-яЁё]{2,}/u.test(token)) return true;
	if (/^[A-Za-z]{3,}$/.test(token)) return true;
	return /^(?:[A-Z][a-z]|[a-z][A-Z])$/.test(token);
}

function findBareWordSubscript(formula: string): string | undefined {
	for (const subscript of extractBracedSubscripts(formula)) {
		const bare = stripCommandGroups(subscript, STRUCTURED_COMMANDS).replace(
			/\\[A-Za-z]+/g,
			' ',
		);
		for (const match of bare.matchAll(/[A-Za-zА-Яа-яЁё]+/gu)) {
			if (isWordSubscript(match[0])) return match[0];
		}
	}
	return undefined;
}

function findBareMultiletterIdentifier(formula: string): string | undefined {
	const withoutGroups = stripCommandGroups(formula, STRUCTURED_COMMANDS);
	const withoutScripts = stripBracedScripts(withoutGroups).replace(
		/\\[A-Za-z]+/g,
		' ',
	);
	for (const match of withoutScripts.matchAll(/[A-Za-z]{3,}/g)) {
		if (!KNOWN_UPRIGHT_TOKENS.has(match[0])) return match[0];
	}
	return undefined;
}

function findUnboldTransposedMatrix(formula: string): string | undefined {
	const withoutBold = stripCommandGroups(formula, BOLD_COMMANDS);
	const match =
		/(?<![\\A-Za-z])([A-Z])\s*\^\s*(?:\{\s*(?:\\(?:mathrm|text|stoabbr)\s*\{\s*T\s*\}|\\top|T)\s*\}|\\top|T)(?![A-Za-z])/.exec(
			withoutBold,
		);
	return match?.[1];
}

export function validateFormulaTypography(
	file: string,
	content: string,
	formula: string,
	index: number,
	issues: SourcePreflightIssue[],
): void {
	const clean = stripEquationLabel(formula);
	const wordSubscript = findBareWordSubscript(clean);
	if (wordSubscript) {
		issues.push(
			issue(
				'formula-bare-upright-subscript',
				`formula contains bare word subscript "${wordSubscript}". Wrap descriptive subscripts in \\stoabbr{${wordSubscript}} for upright STO notation.`,
				file,
				lineNumberAt(content, index),
				'warning',
			),
		);
	}
	const bareIdentifier = findBareMultiletterIdentifier(clean);
	if (bareIdentifier) {
		issues.push(
			issue(
				'formula-bare-multiletter-identifier',
				`formula contains bare multi-letter identifier "${bareIdentifier}". Use \\stoabbr{${bareIdentifier}} or \\operatorname{${bareIdentifier}} for upright notation.`,
				file,
				lineNumberAt(content, index),
				'warning',
			),
		);
	}
	const unboldMatrix = findUnboldTransposedMatrix(clean);
	if (unboldMatrix) {
		issues.push(
			issue(
				'formula-unbold-matrix-transpose',
				`formula contains unbold transposed symbol "${unboldMatrix}". Use \\stomat{${unboldMatrix}} if it denotes a matrix per STO.`,
				file,
				lineNumberAt(content, index),
				'warning',
			),
		);
	}
}
