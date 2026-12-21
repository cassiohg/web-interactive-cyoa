import { HTML_NAMESPACE_URI } from './constants';

const SVG_NAMESPACE_URI = 'http://www.w3.org/2000/svg';
const ROOT_STATE_CLASSES = new Set(['frozen', 'forceSelected', 'locked', 'unselectable', 'selected']);
const ID_REFERENCES = new Set([
	'for', 'form', 'headers', 'itemref', 'list', 'popovertarget', 'commandfor', 'contextmenu', 'interestfor',
	'aria-activedescendant', 'aria-controls', 'aria-describedby', 'aria-details', 'aria-errormessage',
	'aria-flowto', 'aria-labelledby', 'aria-owns',
]);
const SVG_URL_ATTRIBUTES = new Set([
	'clip-path', 'color-profile', 'cursor', 'fill', 'filter', 'marker', 'marker-start', 'marker-mid', 'marker-end',
	'mask', 'stroke',
]);
const CSS_ESCAPE = /\\(?:[\da-f]{1,6}(?:\r\n|[\t\n\f\r ])?|\r\n|[\s\S])/gi;
const CSS_STRING = '"(?:' + CSS_ESCAPE.source + '|[^"\\\\])*"|\'(?:' + CSS_ESCAPE.source + '|[^\'\\\\])*\'';
const CSS_URL = new RegExp([
	/\/\*[\s\S]*?\*\//.source,
	'(\\burl\\(\\s*)(' + CSS_STRING + '|(?:' + CSS_ESCAPE.source + '|[^)\\s\\\\\'"])+)(\\s*\\))',
	CSS_STRING,
].join('|'), 'gi');

/** Returns the source's class attribute as it appears on a mirror root. */
export function mirrorRootClass(source: Element): string | null {
	const classes = Array.from(source.classList);
	if (classes.some(name => ROOT_STATE_CLASSES.has(name))) {
		return classes.filter(name => !ROOT_STATE_CLASSES.has(name)).join(' ') || null;
	}
	return source.getAttribute('class');
}

/**
 * Copies the current source DOM, then rewrites IDs and references within the retained copy.
 * @param source The source instance or fragment supplying the current markup.
 * @param receiverId The receiving summary or picker's saved ID.
 * @param excluded Real summary elements whose subtrees cannot be copied.
 * @param sourceStyle Inline style of a source element before any WIC display override.
 * @param kind Which provided element receives the copy.
 * @param pairs Optional collection of each retained original and copied element.
 * @returns A detached mirror ready for visibility and collision checks.
 */
export function copyMirror<Source extends Element | DocumentFragment>(
	source: Source, receiverId: string, excluded: WeakSet<Element>, sourceStyle: string | null,
	kind: 'summary' | 'picker' = 'summary',
	pairs: [Element, Element][] = [],
): Source {
	const root = source.cloneNode(true) as Source;
	const sourceElement = source.nodeType === 1 ? source as Element : undefined;
	const ids = new Map<string, string>();

	// Element roots carry their own attributes. A fragment contributes its children to the same copy.
	if (sourceElement) {
		const copy = root as Element;
		if (sourceStyle === null) copy.removeAttribute('style');
		else if (copy.getAttribute('style') !== sourceStyle) copy.setAttribute('style', sourceStyle);
		pairs.push([sourceElement, copy]);
	} else {
		pairChildren(source, root);
	}

	// Keep the original alongside each copy so exclusions use element identity, including after a source ID edit.
	for (const [original, copy] of pairs) {
		const id = original.getAttribute('id');
		if (id !== null) {
			const mirrorId = receiverId + '__' + id;
			ids.set(id, mirrorId);
			copy.id = mirrorId;
		}
		pairChildren(contentOf(original), contentOf(copy));
	}

	// All included targets are known now, including IDs that appear after their references in document order.
	if (ids.size) {
		for (const [original, copy] of pairs) rewriteReferences(original, copy, ids, source.ownerDocument.URL);
	}
	if (sourceElement) {
		const copy = root as Element;
		if (kind === 'summary') {
			const classes = mirrorRootClass(sourceElement);
			if (classes === null) copy.removeAttribute('class');
			else if (copy.getAttribute('class') !== classes) copy.setAttribute('class', classes);
		}
		copy.removeAttribute('hidden');
	}
	return root;

	// Snapshot both child lists so exclusions leave later original and copied siblings paired by their original positions.
	function pairChildren(original: ParentNode, copy: ParentNode): void {
		const originalChildren = Array.from(original.children);
		const copiedChildren = Array.from(copy.children);
		for (const [index, child] of originalChildren.entries()) {
			const copiedChild = copiedChildren[index]!;
			if (excluded.has(child) || (kind === 'summary' && suppliesStylesheet(child))) copiedChild.remove();
			else pairs.push([child, copiedChild]);
		}
	}
}

function contentOf(element: Element): Element | DocumentFragment {
	return element.namespaceURI === HTML_NAMESPACE_URI && element.localName === 'template'
		? (element as HTMLTemplateElement).content : element;
}

function suppliesStylesheet(element: Element): boolean {
	return element.localName === 'style' || (element.localName === 'link' &&
		/(?:^|[\t\n\f\r ])stylesheet(?:$|[\t\n\f\r ])/i.test(element.getAttribute('rel') ?? ''));
}

/** Applies the appropriate reference grammar while leaving unrelated attribute text untouched. */
function rewriteReferences(original: Element, copy: Element, ids: ReadonlyMap<string, string>, documentUrl: string): void {
	for (const attribute of Array.from(copy.attributes)) {
		const { localName: name, value } = attribute;
		let rewritten = value;
		if (ID_REFERENCES.has(name)) {
			rewritten = value.replace(/[^\t\n\f\r ]+/g, token => ids.get(token) ?? token);
		} else if (name === 'href') {
			rewritten = rewriteFragment(value, original.baseURI, documentUrl, ids);
		} else if (name === 'style' || (copy.namespaceURI === SVG_NAMESPACE_URI && SVG_URL_ATTRIBUTES.has(name))) {
			// Skip comments and standalone CSS strings.
			rewritten = value.replace(CSS_URL, (match, prefix: string | undefined, token: string, suffix: string) => {
				if (!prefix) return match;
				const quoted = token.startsWith('"') || token.startsWith("'");
				const url = decodeCssEscapes(quoted ? token.slice(1, -1) : token);
				const target = rewriteFragment(url, original.baseURI, documentUrl, ids);
				return target === url ? match : prefix + '"' + target.replace(/["\\]/g, '\\$&') + '"' + suffix;
			});
		} else if (copy.namespaceURI === SVG_NAMESPACE_URI && (name === 'begin' || name === 'end')) {
			// A SMIL timing value may refer to another element via its ID followed by a dot and an event or syncbase.
			rewritten = value.replace(/(^|;)(\s*)([^;\s]+)\.([a-zA-Z][\w-]*)/g,
				(match, separator: string, space: string, id: string, event: string) =>
					ids.has(id) ? separator + space + ids.get(id) + '.' + event : match);
		}
		if (rewritten !== value) copy.setAttributeNS(attribute.namespaceURI, attribute.name, rewritten);
	}
}

/** Decodes the escapes CSS uses when reading a URL token or quoted string. */
function decodeCssEscapes(value: string): string {
	return value.replace(CSS_ESCAPE, escape => {
		const text = escape.slice(1);
		if (/^[\r\n\f]/.test(text)) return '';
		if (!/^[\da-f]/i.test(text)) return text;
		const codePoint = Number.parseInt(text, 16);
		return codePoint === 0 || codePoint > 0x10FFFF || (codePoint >= 0xD800 && codePoint <= 0xDFFF)
			? '\uFFFD' : String.fromCodePoint(codePoint);
	});
}

/** Rewrites a fragment only when its URL resolves to this document and its target occurs in the copy. */
function rewriteFragment(value: string, base: string, documentUrl: string, ids: ReadonlyMap<string, string>): string {
	const rawFragment = value.indexOf('#');
	if (rawFragment === -1) return value;
	try {
		const url = new URL(value, base);
		const id = decodeURIComponent(url.hash.slice(1));
		url.hash = '';
		const target = ids.get(id);
		if (target !== undefined && url.href === documentUrl.split('#', 1)[0]) {
			const fragment = encodeURIComponent(target).replace(/['()]/g, char =>
				'%' + char.charCodeAt(0).toString(16).toUpperCase());
			return value.slice(0, rawFragment + 1) + fragment;
		}
	} catch {
		// Invalid URLs and malformed escapes remain as authored.
	}
	return value;
}

/** Finds an ID collision against the document and other copies staged for this receiver. */
export function findDuplicateId(root: Element, staged: ReadonlySet<string>, ids: Set<string>): string | undefined {
	for (const element of [root, ...Array.from(root.querySelectorAll('[id]'))]) {
		if (!element.hasAttribute('id')) continue;
		const { id } = element;
		if (staged.has(id) || ids.has(id) || root.ownerDocument.getElementById(id)) return id;
		ids.add(id);
	}
}
