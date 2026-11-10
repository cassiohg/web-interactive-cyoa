import { allocateId } from '../../src/id-allocator.ts';

/** Consumes one ID so a test can predict subsequent candidates without resetting the shared sequence. */
export function nextIdNumber(document: Document): number {
	const id = allocateId(document.createElement('div'));
	return Number(id.slice('div_'.length)) + 1;
}
