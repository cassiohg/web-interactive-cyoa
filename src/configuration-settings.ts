import { diagnostics } from './diagnostics';

export interface SubstitutionStrings {
	readonly scope: string;
	readonly index: string;
}

export const DEFAULT_SUBSTITUTION_STRINGS: SubstitutionStrings = { scope: '@', index: '$' };

const RESERVED_SUBSTITUTION_CHARACTERS = /[a-zA-Z0-9_.+*/^%?!&=|><(),;:'"\\#\[\]~\s\p{White_Space}-]/u;

function readSubstitutionString(source: Element, attributeName: '@' | '$'): string | undefined {
	const attribute = source.getAttributeNode(attributeName);
	if (!attribute) return undefined;
	const attributeValue = attribute.value;
	if (attributeValue.trim() === '') {
		if (attributeValue !== '') attribute.value = '';
		return '';
	}

	if (RESERVED_SUBSTITUTION_CHARACTERS.test(attributeValue)) {
		diagnostics.error({
			source,
			attributeName,
			attributeValue,
			reason: 'The substitution string contains a reserved character.',
		});
		return undefined;
	}
	return attributeValue;
}

/** Saves the initial substitution strings and keeps only accepted authored settings in the document. */
export function initializeConfigurationSettings(document: Document, keepConfigurations: boolean): SubstitutionStrings {
	const configurations = document.querySelectorAll('wic-configuration');
	const first = configurations[0];
	if (!first) return DEFAULT_SUBSTITUTION_STRINGS;

	const authoredScope = readSubstitutionString(first, '@');
	const authoredIndex = readSubstitutionString(first, '$');
	const scope = authoredScope || DEFAULT_SUBSTITUTION_STRINGS.scope;
	const index = authoredIndex || DEFAULT_SUBSTITUTION_STRINGS.index;
	const conflict = scope.startsWith(index) || index.startsWith(scope);

	if (conflict) {
		diagnostics.error({
			source: first,
			reason: 'Substitution strings must be different, and neither may be a prefix of the other.',
			details: { scope, index },
		});
	}

	if (keepConfigurations) {
		if (conflict || authoredScope === undefined) first.removeAttribute('@');
		if (conflict || authoredIndex === undefined) first.removeAttribute('$');
	}
	configurations.forEach(element => {
		if (element !== first || !keepConfigurations) element.remove();
	});

	return conflict ? DEFAULT_SUBSTITUTION_STRINGS : { scope, index };
}
