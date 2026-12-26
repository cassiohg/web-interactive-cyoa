/**
 * Happy DOM does not parse the punctuation in WIC's template element names. Parse controlled
 * test markup with temporary names, then construct the corresponding elements explicitly.
 * Browser tests exercise the original markup and native HTML parser independently.
 */
export function setTemplateMarkup(root: Element, markup: string): void {
	root.innerHTML = markup
		.replace(/<(\/?)p\?(?=[\s/>])/g, '<$1wic-test-placeholder')
		.replace(/<(\/?)r!(?=[\s/>])/g, '<$1wic-test-replacement');

	const restore = (parent: ParentNode): void => {
		for (const child of Array.from(parent.children)) {
			const name = child.localName === 'wic-test-placeholder' ? 'p?'
				: child.localName === 'wic-test-replacement' ? 'r!' : undefined;
			if (name) {
				const element = child.ownerDocument.createElement(name);
				for (const attribute of child.attributes) element.setAttributeNode(attribute.cloneNode() as Attr);
				element.append(...Array.from(child.childNodes));
				child.replaceWith(element);
				restore(element);
			} else if (child.localName === 'template') {
				restore((child as HTMLTemplateElement).content);
			} else restore(child);
		}
	};
	restore(root);
}

/** Happy DOM also rejects CSS escapes in type selectors for these element names. */
export function templateElements(root: ParentNode, name: 'p?' | 'r!'): Element[] {
	return Array.from(root.querySelectorAll('*')).filter(element => element.localName === name);
}
