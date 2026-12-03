export * from './archive';
export { finalizeAppendixToc } from './appendix-toc';
export { applyFigureDocumentPolicy } from './figure-policy';
export {
	normalizeDocxNumbering,
	splitSharedAbstractNumbering,
} from './numbering';
export { applyDataTableSpacing } from './table-spacing';
export * from './table-font-size';
export * from './table-merge';
export * from './table-merge-candidates';
export * from './table-widths';
export {
	enforceStrictStoDocx,
	isStrictStoDocx,
	normalizeStrictStoBuffer,
} from './strict-sto';
export * from './xml-elements';
