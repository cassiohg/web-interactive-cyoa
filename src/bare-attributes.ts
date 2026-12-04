import { diagnostics } from './diagnostics';

/**
 * Warns about and clears a nonempty value on a bare attribute.
 * @param attribute The attribute attached to the element supplying the setting.
 */
export function discardBareAttributeValue(attribute: Attr): void {
	const attributeValue = attribute.value;
	if (attributeValue === '') return;
	diagnostics.warn({
		source: attribute.ownerElement!,
		attributeName: attribute.name,
		attributeValue,
		reason: `The ${attribute.name} attribute ignores its value.`,
	});
	attribute.value = '';
}

/**
 * @param name The full attribute name to check.
 * @param index The accepted index substitution string.
 * @returns The enclosing index depth named by an entire run, or zero for other names.
 */
export function indexAttributeDepth(name: string, index: string): number {
	if (!name.startsWith(index) || name.length % index.length !== 0) return 0;
	const depth = name.length / index.length;
	return name === index.repeat(depth) ? depth : 0;
}
