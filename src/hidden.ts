interface HiddenStyle {
	readonly original: string | null;
	readonly applied: string | null;
	readonly display: string;
	readonly priority: string;
}

/** Inline styles saved while WIC hides elements. */
export type HiddenStyles = WeakMap<Element, HiddenStyle>;

/**
 * Returns the inline style without WIC's temporary display override.
 * @param element Element whose inline style should be restored or copied.
 * @param hiddenStyles Styles saved for hidden elements in this WIC lifetime.
 */
export function authoredInlineStyle(element: Element, hiddenStyles: HiddenStyles): string | null {
	const current = element.getAttribute('style');
	const saved = hiddenStyles.get(element);
	if (!saved) return current;
	if (current === saved.applied) return saved.original;

	// Preserve edits made to other declarations while the display override was active.
	const { style } = element as HTMLElement;
	if (current === null || style.getPropertyValue('display') !== 'none' ||
		style.getPropertyPriority('display') !== 'important') return current;
	const copy = element.ownerDocument.createElement('div');
	copy.setAttribute('style', current);
	copy.style.setProperty('display', saved.display, saved.priority);
	return copy.getAttribute('style') || (saved.original === null ? null : '');
}

/** Applies or restores the inline display override used to hide an HTML element. */
function setHiddenDisplay(element: Element, hidden: boolean, hiddenStyles: HiddenStyles): void {
	if (hidden && !hiddenStyles.has(element)) {
		const { style } = element as HTMLElement;
		const original = element.getAttribute('style');
		const display = style.getPropertyValue('display');
		const priority = style.getPropertyPriority('display');
		style.setProperty('display', 'none', 'important');
		hiddenStyles.set(element, { original, applied: element.getAttribute('style'), display, priority });
	} else if (!hidden && hiddenStyles.has(element)) {
		const authored = authoredInlineStyle(element, hiddenStyles);
		hiddenStyles.delete(element);
		if (authored === null) element.removeAttribute('style');
		else if (authored !== element.getAttribute('style')) element.setAttribute('style', authored);
	}
}

/**
 * Sets or clears WIC's hidden attribute and inline display override on an HTML element.
 * @param element HTML element whose visibility is changing.
 * @param hidden Whether WIC should hide the element.
 * @param hiddenStyles Styles saved for hidden elements in this WIC lifetime.
 */
export function setHidden(element: Element, hidden: boolean, hiddenStyles: HiddenStyles): void {
	setHiddenDisplay(element, hidden, hiddenStyles);
	element.toggleAttribute('hidden', hidden);
}

/**
 * Keeps the document hidden from script evaluation through initialization.
 * @param document Document whose async head script opted into render blocking.
 * @returns Cleanup for the temporary changes when the executing script opted in.
 */
export function hideDocumentForInitialization(document: Document): (() => void) | undefined {
	if (!document.currentScript?.matches('head > script[async][blocking~="render"]')) return;

	// The document element is available even when the parser has yet to create the body.
	const root = document.documentElement;
	const hiddenStyles: HiddenStyles = new WeakMap();
	const addedHidden = !root.hasAttribute('hidden');
	setHiddenDisplay(root, true, hiddenStyles);
	if (addedHidden) root.setAttribute('hidden', '');

	return () => {
		setHiddenDisplay(root, false, hiddenStyles);
		if (addedHidden && root.getAttribute('hidden') === '') root.removeAttribute('hidden');
	};
}
