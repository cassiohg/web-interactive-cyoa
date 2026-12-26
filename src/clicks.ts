import { handleClonerClick, handleClonerRemoverClick, observeClonerAvailability } from './cloning';
import { initializeElements } from './elements-initialization';
import { handleDecrementClick, handleIncrementClick } from './increments';
import { handlePickerClick, handlePickerOptionClick } from './picker';
import { reset } from './reset';
import { handleRerollClick, handleRollClick } from './rolls';
import { getWicState } from './wic-state';

/**
 * Installs delegated WIC click handling once for the current page.
 * @param document Document containing the prepared instances and provided elements.
 */
export function initializeClicks(document: Document): void {
	const wic = getWicState();
	if (wic.clicksInitialized) return;
	wic.clicksInitialized = true;
	observeClonerAvailability(wic, document);

	// The first eligible element receives the click, including when its action is unavailable.
	document.addEventListener('click', event => {
		if (!wic.clicksEnabled || wic.rollAnimation) return;
		const path = event.composedPath();
		if (path.some(target => wic.summaries.mirrorRoots.has(target))) return;
		const copyIndex = path.findLastIndex(target => wic.displayCopies.roots.has(target));
		for (let index = Math.max(0, copyIndex); index < path.length; index++) {
			const target = path[index]!;
			if (handlePickerOptionClick(wic, target)) return;
			const configuration = wic.preparedElements.get(target as Element);
			if (typeof configuration !== 'object') continue;
			switch (configuration.kind) {
				case 'instance':
					if (!configuration.toggleSelection) continue;
					return configuration.toggleSelection();
				case 'cloner':
					return handleClonerClick(wic, configuration, initializeElements);
				case 'cloner-remover':
					return handleClonerRemoverClick(wic, configuration);
				case 'increment':
					return handleIncrementClick(wic, configuration);
				case 'decrement':
					return handleDecrementClick(wic, configuration);
				case 'roll':
					return handleRollClick(wic, configuration);
				case 'reroll':
					return handleRerollClick(wic, configuration);
				case 'picker':
					return handlePickerClick(wic, configuration);
				case 'reset':
					return reset(configuration);
			}
		}
	}, true);
}
