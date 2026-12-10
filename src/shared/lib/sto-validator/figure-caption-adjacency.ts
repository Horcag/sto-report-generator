import {
	extractWordText,
	getReportBodyElements,
	isParagraphXml,
	isVisibleParagraph,
	paragraphHasDrawing,
	paragraphHasStyle,
} from './body-xml';

// A labeled sequence must start at а, continue in order and end in one caption.
export function countImagesWithoutFollowingCaption(
	docXml: string,
	stylesXml: string,
): number {
	const elements = getReportBodyElements(docXml).filter(
		e =>
			!isParagraphXml(e) ||
			isVisibleParagraph(e) ||
			paragraphHasDrawing(e),
	);
	const draw = (e?: string) =>
		!!e && isParagraphXml(e) && paragraphHasDrawing(e);
	const style = (e: string | undefined, id: string) =>
		!!e && isParagraphXml(e) && paragraphHasStyle(e, stylesXml, id);
	const caption = (e?: string) =>
		!!e &&
		style(e, 'FigureCaption') &&
		/^Рисунок\s+/iu.test(extractWordText(e).trim());
	const labels = 'абвгдеж';
	let failures = 0;
	for (let i = 0; i < elements.length; i++) {
		const e = elements[i];
		if (style(e, 'FigurePanelLabel')) {
			failures++;
			continue;
		}
		if (!draw(e)) continue;
		if (caption(elements[i + 1])) continue;
		let end = i;
		let count = 0;
		while (
			count < labels.length &&
			draw(elements[end]) &&
			style(elements[end + 1], 'FigurePanelLabel') &&
			extractWordText(elements[end + 1]).trim() === `${labels[count]})`
		) {
			end += 2;
			count++;
		}
		if (count >= 2 && caption(elements[end])) i = end;
		else failures++;
	}
	return failures;
}
