/** Saved IDs that may be absent from the live document. */
export type ReservedIds = Pick<ReadonlySet<string>, 'has'>;

let nextNumber = 1;

/**
 * Allocates IDs using one sequence shared across callers and tag names.
 *
 * @param element Element whose authored ID is preserved or whose missing ID is assigned.
 * @param reservedIds Additional IDs to skip, including saved sources removed from the document.
 * @returns The element's preserved or assigned ID.
 */
export function allocateId(element: Element, reservedIds?: ReservedIds): string {
	// Preserve authored values, including empty IDs.
	if (element.hasAttribute('id')) return element.id;

	// Consume each attempted number, checking both live and saved IDs before assigning a candidate.
	const document = element.ownerDocument;
	let id: string;
	do {
		id = `${element.localName.replaceAll('-', '_')}_${nextNumber}`;
		nextNumber += 1;
	} while (document.getElementById(id) !== null || reservedIds?.has(id));

	// Store the ID so later requests preserve it without consuming another number.
	element.id = id;
	return id;
}
