const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
const PRIVATE_USE_PATTERN = /[\uE000-\uF8FF]/;

export const UPRIGHT_OPERATOR_COMMANDS = new Set([
	'\\arccos',
	'\\arcsin',
	'\\arctan',
	'\\arg',
	'\\cos',
	'\\cosh',
	'\\cot',
	'\\coth',
	'\\csc',
	'\\deg',
	'\\det',
	'\\dim',
	'\\exp',
	'\\gcd',
	'\\hom',
	'\\inf',
	'\\ker',
	'\\lg',
	'\\lim',
	'\\liminf',
	'\\limsup',
	'\\ln',
	'\\log',
	'\\max',
	'\\min',
	'\\Pr',
	'\\sec',
	'\\sin',
	'\\sinh',
	'\\sup',
	'\\tan',
	'\\tanh',
]);

function isBinaryModOperator(
	tagName: string,
	command: string,
	text: string,
): boolean {
	return (
		tagName === 'mo' &&
		command.includes('\\mmlToken{mo}') &&
		text.trim() === 'mod'
	);
}

function isUprightMulticharIdentifier(
	tagName: string,
	variant: string,
	text: string,
): boolean {
	const trimmed = text.trim();
	return (
		tagName === 'mi' &&
		trimmed.length > 1 &&
		!PRIVATE_USE_PATTERN.test(trimmed) &&
		(!variant || variant === 'normal')
	);
}

/** Preserve named operators, multi-character \mathrm identifiers and \bmod as upright mtext. */
export function normalizeUprightMathMlIdentifiers(mathMl: Document): void {
	for (const identifier of [
		...mathMl.getElementsByTagName('mi'),
		...mathMl.getElementsByTagName('mo'),
	]) {
		const tagName = identifier.tagName.toLowerCase();
		const command = identifier.getAttribute('data-latex') ?? '';
		const variant = identifier.getAttribute('mathvariant') ?? '';
		const text = identifier.textContent ?? '';
		const binaryMod = isBinaryModOperator(tagName, command, text);
		const namedOperator =
			command.startsWith('\\operatorname{') ||
			UPRIGHT_OPERATOR_COMMANDS.has(command);
		const multicharUpright = isUprightMulticharIdentifier(
			tagName,
			variant,
			text,
		);
		if (!binaryMod && !namedOperator && !multicharUpright) continue;
		const upright = mathMl.createElementNS(MATHML_NS, 'mtext');
		for (const attribute of [...identifier.attributes]) {
			upright.setAttribute(attribute.name, attribute.value);
		}
		upright.textContent = binaryMod ? '\u00a0mod\u00a0' : text;
		identifier.replaceWith(upright);
	}
}
