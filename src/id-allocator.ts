/**
 * Creates an on-demand ID allocator shared by one document's runtime.
 * Create it once and retain the returned function across removals and resets.
 *
 * @param document Document whose existing IDs must be avoided.
 * @returns A function accepting an element and returning its preserved or assigned ID.
 */
export function createIdAllocator(document: Document): (element: Element) => string {
	// Keep one sequence for every element type and consumer of this allocator.
	let nextNumber = 1;

	return element => {
		// Preserve authored values, including empty IDs; invalid HTML belongs to the designer.
		if (element.hasAttribute('id')) {
			return element.id;
		}

		// Consume each attempted number so occupied candidates cannot stall allocation.
		let id: string;
		do {
			id = `${element.localName}_${nextNumber}`;
			nextNumber += 1;
		} while (document.getElementById(id) !== null);

		// Store the ID so later requests preserve it without consuming another number.
		element.id = id;
		return id;
	};
}
