/**
 * Toggles the nearest element with a selected attribute, as described in `docs/design/reactivity.md#click-selection`.
 *
 * @param event - The click bubbling to the document.
 * @returns Nothing.
 */
export function handleSelectionClick(event: MouseEvent): void {
	if (!(event.target instanceof Element)) return;

	// closest checks the clicked element itself, then walks through its ancestors to find one target.
	const target = event.target.closest('[selected]');
	target?.classList.toggle('selected');
}
