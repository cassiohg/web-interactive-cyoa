import type { CapturedAttributes, WicElementConfiguration } from './configuration-data';
import { diagnostics } from './diagnostics';
import { isInDisplayCopy, unobserveDisplayCopies } from './display-copies';
import { evaluateExpressionResult } from './expression-evaluation';
import { getExpressionSource } from './expression-readers';
import { removeDecrement, removeIncrement } from './increments';
import { ownedPickerExpansion, removePickerElements } from './picker';
import {
	activateReactivity, applyProvidedState, initializeProvidedStates, pauseReactivity, queueLimitCheck, settleReactivity,
	type ProvidedStates,
} from './reactivity';
import { removeReroll, removeRoll } from './rolls';
import { applyRemovedShowTargets, publishPairedShows, removeShowPairings } from './shows';
import { removeSummaryElements } from './summary';
import { findSavedTemplate, type SavedTemplate } from './template-discovery';
import type { PreparationBatch } from './template-expansion';
import { getOptionalAttribute, isInDocument, querySavedSelector, rejectSavedAttribute } from './wic-elements-with-targets';
import type { WicState } from './wic-state';

interface ClonerSettings extends ProvidedStates {
	readonly kind: 'cloner';
	readonly template: SavedTemplate | null;
	limit: number | null;
	readonly mode: 'child' | 'sibling';
	readonly order: 'before' | 'after';
	locationTarget: Element | null;
}

interface ClonerRemoverSettings extends ProvidedStates {
	readonly kind: 'cloner-remover';
	readonly order: 'first' | 'last';
	cloner: Element | null;
	lockedByExpression: boolean;
}

export type ClonerConfiguration = WicElementConfiguration & ClonerSettings;
export type ClonerRemoverConfiguration = WicElementConfiguration & ClonerRemoverSettings;

/** A prepared cloner and its retained clones in creation order. */
export interface Cloner {
	readonly configuration: ClonerConfiguration;
	/** The applied value is available to callbacks before Solid commits signal writes. */
	frozen: boolean;
	lockedByExpression: boolean;
	/** WIC keeps a failed attempt's error until it successfully inserts a later clone. */
	insertionFailed: boolean;
	/** WIC retains roots that page code detaches so a remover can still select them. */
	readonly roots: Set<Element>;
	/** WIC refreshes these removers' locks when the retained clone count changes. */
	readonly removers: Set<ClonerRemoverConfiguration>;
}

/** A clone's ownership and configurations, including any clipboards removed during expansion. */
export interface Clone {
	readonly cloner: Cloner;
	readonly configurations: PreparationBatch['wicElementsConfigurations'];
}

/**
 * Validates a cloner's saved template and placement settings before resolving its location.
 * @param element The cloner element used for diagnostics.
 * @param attributes Authored and scope-substituted values captured during the element's visit.
 * @param templates The saved template definitions.
 * @returns Effective settings with the default cap and an unresolved location target.
 */
export function readClonerSettings(
	element: Element, attributes: CapturedAttributes, templates: ReadonlyMap<string, SavedTemplate>,
): ClonerSettings {
	// Use the bound declaration ID and save its definition for later clone creation.
	const attribute = attributes.get('template');
	let template = attribute && findSavedTemplate(templates, attribute.resolvedValue);
	if (attribute && (!template || template.unwrap)) {
		rejectSavedAttribute(element, 'template', attribute, template
			? 'The wic-cloner template cannot declare or inherit unwrap.'
			: 'The wic-cloner template attribute must name a saved template.');
		template = undefined;
	}
	return {
		kind: 'cloner', template: template ?? null,
		limit: null,
		mode: readAttributeChoice(element, attributes, 'mode', 'child', 'sibling'),
		order: readAttributeChoice(element, attributes, 'order', 'after', 'before'),
		locationTarget: null,
	};
}

/**
 * Validates the remover's saved order before resolving its pairing.
 * @param element The remover element used for diagnostics.
 * @param attributes Authored and scope-substituted values captured during the element's visit.
 * @returns The effective order, initially empty pairing, and default lock expression result.
 */
export function readClonerRemoverSettings(element: Element, attributes: CapturedAttributes): ClonerRemoverSettings {
	return {
		kind: 'cloner-remover',
		order: readAttributeChoice(element, attributes, 'order', 'last', 'first'),
		cloner: null,
		lockedByExpression: false,
	};
}

/** Reads one fixed choice and supplies the internal default when the attribute is missing or invalid. */
function readAttributeChoice<T extends string>(
	element: Element, attributes: CapturedAttributes, name: string, fallback: T, alternative: T,
): T {
	const attribute = getOptionalAttribute(attributes, name);
	if (!attribute || attribute.resolvedValue === fallback) return fallback;
	if (attribute.resolvedValue === alternative) return alternative;
	rejectSavedAttribute(element, name, attribute,
		`The ${element.localName} ${name} attribute must be "${fallback}" or "${alternative}".`);
	return fallback;
}

/**
 * Looks up the first eligible match for the cloner's saved location, reporting malformed syntax once.
 * @param state Shared mirror-root identity.
 * @param configuration The cloner and its saved selector.
 * @returns The matching element, or null when the location is missing or invalid.
 */
export function findClonerLocation(state: WicState, configuration: ClonerConfiguration): Element | null {
	const attribute = configuration.attributes.get('location');
	if (!attribute || attribute.rejected) return null;
	const { element } = configuration;
	const matches = querySavedSelector(element, 'location', attribute,
		selector => element.ownerDocument.querySelectorAll(selector));
	if (matches) {
		for (const match of Array.from(matches)) {
			if (!isInDisplayCopy(match, state.displayCopies.roots)) return match;
		}
	}
	return null;
}

/**
 * Creates and initializes one instance for a cloner click.
 * @param state Shared state for the current page.
 * @param configuration The clicked cloner's saved configuration.
 * @param initializeElements Prepares the instance and registers it before settling reactivity.
 */
export function handleClonerClick(
	state: WicState, configuration: ClonerConfiguration,
	initializeElements: (root: Element, registerPreparedClone: (preparation: PreparationBatch) => void) => void,
): void {
	// Settling can change the lock, cap, or freeze state and can remove the clicked cloner with a clone.
	settleReactivity(state);
	const cloner = state.cloners.get(configuration.element);
	if (!cloner || cloner.configuration !== configuration || cloner.frozen) return;
	// WIC blocks clicks before insertion because authored callbacks can run before initialization pauses reactivity.
	state.clicksEnabled = false;
	try {
		// Initialization expands the new element in place and saves its records before reactive effects run.
		const root = insertClone(state, cloner);
		if (root) initializeElements(root, preparation => registerClone(state, cloner, root, preparation));
	} finally {
		// WIC also restores clicks when a cloner cannot insert a clone.
		state.clicksEnabled = true;
	}
}

/**
 * Removes a batch of retained clones from a remover click and settles reactivity after cleanup.
 * @param state Shared state for the current page.
 * @param configuration The clicked remover's saved configuration.
 */
export function handleClonerRemoverClick(state: WicState, configuration: ClonerRemoverConfiguration): void {
	// Check the saved pairing after settling, which can remove the clicked control or change which clones are retained.
	settleReactivity(state);
	if (state.preparedElements.get(configuration.element) !== configuration) return;
	const cloner = configuration.cloner && state.cloners.get(configuration.cloner);
	if (!cloner || cloner.frozen || removerLocked(cloner, configuration)) return;

	// A change to .error can invoke an authored callback even when the result selects no clones.
	const { clicksEnabled } = state;
	state.clicksEnabled = false;
	let count: number;
	try {
		count = evaluateCloneRemovalCount(state, configuration, cloner.roots.size);
	} finally {
		state.clicksEnabled = clicksEnabled;
	}
	if (count === 0) return;
	const roots = selectClonesToRemove(cloner.roots, configuration.order, count);

	// WIC pauses once for the entire removal so surviving elements evaluate after all contributions are withdrawn.
	pauseReactivity();
	try {
		removeElements(state, roots);
	} finally {
		activateReactivity();
	}
}

/**
 * Registers new cloners and removers after WIC resolves the batch's references.
 * @param state Shared state for the current page.
 * @param cloners The newly prepared cloners and their resolved locations.
 * @param removers The newly prepared removers and their resolved pairings.
 */
export function initializeClonersAndRemovers(
	state: WicState, cloners: readonly ClonerConfiguration[], removers: readonly ClonerRemoverConfiguration[],
): void {
	// Register each cloner and apply its initial classes before processing removers that may appear earlier.
	for (const configuration of cloners) {
		const cloner: Cloner = {
			configuration, roots: new Set(), removers: new Set(), frozen: false,
			lockedByExpression: false, insertionFailed: false,
		};
		state.cloners.set(configuration.element, cloner);
		initializeProvidedStates(configuration, { locked: false, frozen: false });
		applyProvidedState(configuration, 'frozen', false);
		updateClonerAvailability(state, cloner);
	}

	// Record each pairing and apply the initial lock so the cloner can update its removers later.
	for (const configuration of removers) {
		const cloner = configuration.cloner && state.cloners.get(configuration.cloner);
		cloner?.removers.add(configuration);
		const locked = cloner ? removerLocked(cloner, configuration) : false;
		const frozen = cloner?.frozen ?? false;
		initializeProvidedStates(configuration, { locked, frozen });
		applyProvidedState(configuration, 'locked', locked);
		applyProvidedState(configuration, 'frozen', frozen);
		configuration.element.classList.toggle('error', !cloner);
	}
}

/**
 * Applies a valid limit result to a cloner that is still unfrozen.
 * @param state Shared WIC state for checking placement and scheduling excess removal.
 * @param cloner The cloner that owns the expression.
 * @param limit Its accepted integer result.
 */
export function applyClonerLimit(state: WicState, cloner: Cloner, limit: number): void {
	cloner.configuration.limit = limit;
	updateClonerAvailability(state, cloner);
}

/**
 * Applies the cloner's lock expression and checks whether the expression or cap locks the cloner.
 * @param state Shared WIC state for checking placement and scheduling excess removal.
 * @param cloner The cloner that owns the expression.
 * @param locked Whether the current expression result is truthy.
 */
export function applyClonerLock(state: WicState, cloner: Cloner, locked: boolean): void {
	cloner.lockedByExpression = locked;
	updateClonerAvailability(state, cloner);
}

/**
 * Applies a paired remover's lock expression against its cloner's retained roots.
 * @param state Shared registry of active cloners.
 * @param remover The paired remover whose own lock expression was evaluated.
 * @param locked Whether the current expression result is truthy.
 */
export function applyRemoverLock(state: WicState, remover: ClonerRemoverConfiguration, locked: boolean): void {
	const cloner = remover.cloner && state.cloners.get(remover.cloner);
	if (!cloner || cloner.frozen) return;
	remover.lockedByExpression = locked;
	applyProvidedState(remover, 'locked', removerLocked(cloner, remover));
}

/**
 * Applies the cloner's freeze state and resumes its cap checks and locks when it becomes unfrozen.
 * @param state Shared WIC state for refreshing the cloner's lock and checking its cap.
 * @param cloner The cloner and its paired removers.
 * @param frozen The current result of the cloner's freeze expression, or its default on reset.
 */
export function applyClonerFrozen(state: WicState, cloner: Cloner, frozen: boolean): void {
	cloner.frozen = frozen;
	applyProvidedState(cloner.configuration, 'frozen', frozen);
	for (const remover of cloner.removers) applyProvidedState(remover, 'frozen', frozen);
	// Clone counts can change elsewhere in WIC while the cap and the paired controls' locks are held.
	if (!frozen) {
		updateClonerAvailability(state, cloner);
		updateRemoverLocks(cloner);
	}
}

/**
 * Restores the cloners' and removers' defaults and clears count errors on paired removers.
 * @param state The WIC lifetime after clone cleanup.
 * @param elements The matched subtrees, or undefined for a global reset.
 */
export function resetCloners(state: WicState, elements?: ReadonlySet<Element>): void {
	for (const [element, cloner] of state.cloners) {
		// A remover can be inside the reset while its cloner is outside, or vice versa.
		const resetCloner = !elements || elements.has(element);
		for (const remover of cloner.removers) {
			if (elements && !elements.has(remover.element)) continue;
			if (resetCloner) remover.lockedByExpression = false;
			else applyRemoverLock(state, remover, false);
			if (remover.attributes.get('count')?.resolved?.kind === 'expression') {
				remover.element.classList.toggle('error', false);
			}
		}
		if (!resetCloner) continue;
		cloner.configuration.limit = null;
		cloner.lockedByExpression = false;
		applyClonerFrozen(state, cloner, false);
	}
}

/** Checks the node that would receive the clone at the connected location target. */
function insertionParent(state: WicState, locationTarget: Element, mode: ClonerConfiguration['mode']): Node | null {
	// Child mode inserts into the target. Sibling mode inserts into its parent, which may be a shadow root.
	const parent = mode === 'child' ? locationTarget : locationTarget.parentNode;
	// The document already has a root element. WIC also blocks insertion into a summary's mirror tree.
	if (!parent || parent.nodeType === 9 || isInDisplayCopy(parent, state.displayCopies.roots)) return null;
	return parent;
}

/**
 * Removes one batch of connected clones in excess of the current cap.
 * @param state Shared registry of active cloners.
 * @param configuration A cloner queued for limit enforcement.
 * @returns Whether this batch removed roots and produced reactive updates to settle.
 */
export function enforceClonerLimit(state: WicState, configuration: ClonerConfiguration): boolean {
	const { element, limit } = configuration;
	const cloner = state.cloners.get(element);
	if (limit === null || !cloner || cloner.configuration !== configuration || cloner.frozen) return false;

	// Retain the oldest connected roots up to the cap. Detached roots remain available to a remover.
	const allowed = Math.max(0, limit);
	const excess: Element[] = [];
	let count = 0;
	for (const root of cloner.roots) {
		if (isInDocument(root, element.ownerDocument) && ++count > allowed) excess.push(root);
	}
	if (!excess.length) return false;
	removeElements(state, excess.reverse());
	return true;
}

/** Refreshes placement errors and unfrozen locks, then returns the insertion parent when an attempt can proceed. */
function updateClonerAvailability(state: WicState, cloner: Cloner, retryLocation = false): Node | null {
	const { configuration } = cloner;
	const { element, limit, mode, template } = configuration;
	let target = configuration.locationTarget;
	// Keep the saved target while connected to this document. Only a cloner click retries a missing target's selector.
	if (!target || !isInDocument(target, element.ownerDocument)) {
		if (retryLocation) {
			target = findClonerLocation(state, configuration);
			configuration.locationTarget = target;
		} else {
			target = null;
		}
	}
	const parent = target && insertionParent(state, target, mode);
	const location = configuration.attributes.get('location');
	const canPlace = !!template && !!location && !location.rejected && !!parent;
	element.classList.toggle('error', !canPlace || cloner.insertionFailed);
	if (cloner.frozen) return null;

	// WIC checks the cap independently of the lock expression and defers excess removal until the game state settles.
	let count = 0;
	if (limit !== null) {
		for (const root of cloner.roots) if (isInDocument(root, element.ownerDocument)) count++;
		if (count > Math.max(0, limit)) queueLimitCheck(state, configuration);
	}
	const locked = cloner.lockedByExpression || (limit !== null && count >= limit);
	applyProvidedState(configuration, 'locked', locked);
	return canPlace && !locked ? parent : null;
}

/** Only the remover's own lock expression and the retained clone count determine its lock. */
function removerLocked(cloner: Cloner, remover: ClonerRemoverConfiguration): boolean {
	return remover.lockedByExpression || cloner.roots.size === 0;
}

/** Refreshes each paired remover's lock once the cloner's retained count changes or the pair thaws. */
function updateRemoverLocks(cloner: Cloner): void {
	if (cloner.frozen) return;
	for (const remover of cloner.removers) applyProvidedState(remover, 'locked', removerLocked(cloner, remover));
}

/**
 * Refreshes cloner placement errors and locks when elements enter or leave the document.
 * @param state Shared state containing cloners and their retained clones.
 * @param document The document containing their locations and clones.
 */
export function observeClonerAvailability(state: WicState, document: Document): void {
	const MutationObserver = document.defaultView?.MutationObserver;
	if (!MutationObserver) return;
	const observer = new MutationObserver(records => {
		// Text updates and other non-element edits cannot affect target attachment or the clone limit.
		const changedElements = records.some(record =>
			Array.from(record.addedNodes).some(node => node.nodeType === 1) ||
			Array.from(record.removedNodes).some(node => node.nodeType === 1));
		// Check saved targets and live clone counts now. A later cloner click can retry a missing target's selector.
		if (changedElements) for (const cloner of state.cloners.values()) updateClonerAvailability(state, cloner);
	});
	observer.observe(document, { childList: true, subtree: true });
}

/** Inserts a fresh instance at the saved or retried location, ready for normal element initialization. */
function insertClone(state: WicState, cloner: Cloner): Element | undefined {
	const { configuration } = cloner;
	const { element, template, mode, order } = configuration;
	const document = element.ownerDocument;
	const parent = updateClonerAvailability(state, cloner, true);
	const target = configuration.locationTarget;
	if (!parent || !target || !template) return;

	// Resolve both placement modes to a node to insert before. A null reference appends at the end of the parent.
	const before = mode === 'child' ? (order === 'before' ? target.firstChild : null)
		: (order === 'before' ? target : target.nextSibling);

	// Report the setting used by the operation that failed. Element creation uses the template ID, and insertion uses location.
	let attributeName = 'template';
	try {
		const clone = document.createElement(template.id);
		attributeName = 'location';
		parent.insertBefore(clone, before);
		cloner.insertionFailed = false;
		return clone;
	} catch (error) {
		cloner.insertionFailed = true;
		updateClonerAvailability(state, cloner);
		diagnostics.error({
			source: element, attributeName, attributeValue: configuration.attributes.get(attributeName)?.originalValue ?? null,
			reason: `Unable to insert the clone. ${String(error)}`,
		});
	}
}

/** Retains the clone's records before counter effects can remove the inserted subtree. */
function registerClone(state: WicState, cloner: Cloner, root: Element, preparation: PreparationBatch): void {
	const configurations = preparation.wicElementsConfigurations;
	// Only a prepared instance counts as a clone. Remove the inserted element if expansion produced no instance record.
	if (configurations.get(root)?.kind !== 'instance') {
		removeElements(state, [root]);
		return;
	}
	// Save the batch by root for cleanup, then refresh the cloner and its removers with the new clone recorded.
	state.clones.set(root, { cloner, configurations });
	cloner.roots.add(root);
	publishPairedShows(state, cloner.configuration.element, cloner.roots.size);
	updateClonerAvailability(state, cloner);
	updateRemoverLocks(cloner);
}

/** Evaluates the saved count once, reports errors, and returns the number of retained clones to remove. */
function evaluateCloneRemovalCount(
	state: WicState, remover: ClonerRemoverConfiguration, retainedCount: number,
): number {
	const source = getExpressionSource(remover, 'count');
	if (!source) return 1;

	const result = evaluateExpressionResult(source.expression, state.expressionContext);
	if (result === 'all' || (typeof result === 'number' && Number.isInteger(result) && result >= 0)) {
		remover.element.classList.toggle('error', false);
		return result === 'all' ? retainedCount : Math.min(result, retainedCount);
	}

	diagnostics.error(typeof result === 'object'
		? { ...source.diagnostic, reason: result.reason }
		: {
			...source.diagnostic,
			reason: 'The wic-cloner-remover count expression must return a nonnegative integer or the string "all".',
			details: { value: result },
		});
	remover.element.classList.toggle('error', true);
	return 0;
}

/** Selects a batch from one end of the retained roots in creation order. */
function selectClonesToRemove(roots: Set<Element>, order: ClonerRemoverSettings['order'], count: number): Element[] {
	// The Set starts at the oldest root. For last order, skip the roots older than the requested batch.
	const newestFirst = order === 'last';
	const skip = newestFirst ? roots.size - count : 0;
	const selected: Element[] = [];
	let index = 0;
	for (const root of roots) {
		if (index++ < skip) continue;
		selected.push(root);
		if (selected.length === count) break;
	}
	return newestFirst ? selected.reverse() : selected;
}

/**
 * Removes subtrees and cleans up their prepared elements and any clones they own.
 * @param state Shared state with the saved configuration and clone records.
 * @param roots Elements WIC is removing, such as clone roots or the children replaced by a counter.
 */
export function removeElements(state: WicState, roots: Iterable<Element>): void {
	// Snapshot the supplied roots. Keep a separate set of every element whose saved records need cleanup.
	const removalRoots = new Set(roots);
	if (removalRoots.size === 0) return;
	const elements = new Set(removalRoots);

	// Set iteration visits entries added by the loop once. Collect everything before deleting any ownership records.
	for (const element of elements) {
		// The DOM walk finds current descendants, including clones inserted by later clicks.
		for (const child of element.children) elements.add(child);
		for (const child of element.shadowRoot?.children ?? []) elements.add(child);

		// The saved batch includes clipboards expansion removed. It also lets WIC detach elements moved elsewhere.
		const clone = state.clones.get(element);
		if (clone) {
			for (const prepared of clone.configurations.keys()) {
				elements.add(prepared);
				removalRoots.add(prepared);
			}
		}

		// Removing a cloner also removes every clone it created, including clones in other parts of the page.
		for (const root of state.cloners.get(element)?.roots ?? []) {
			elements.add(root);
			removalRoots.add(root);
		}

		// Independent option sources belong to the picker, including prepared nodes moved outside the fragment.
		const expansion = ownedPickerExpansion(state, element);
		if (expansion) {
			unobserveDisplayCopies(state, expansion.fragment);
			for (const child of expansion.fragment.children) {
				elements.add(child);
				removalRoots.add(child);
			}
			for (const prepared of expansion.preparation?.wicElementsConfigurations.keys() ?? []) {
				elements.add(prepared);
				removalRoots.add(prepared);
			}
		}
	}
	const removedShowTargets = removeShowPairings(state, elements);
	removePickerElements(state, elements);

	// Remove clone ownership and saved preparation records before updating cloner and remover locks.
	for (const element of elements) {
		state.clones.get(element)?.cloner.roots.delete(element);
		state.clones.delete(element);
		const configuration = state.preparedElements.get(element);
		state.preparedElements.delete(element);
		state.preparedScopeIds.delete(element);
		state.preparedIndexScopes.delete(element);
		if (typeof configuration !== 'object') continue;
		// Delete the saved ID only when it still points to this record. A later source may use the same ID.
		const { id } = configuration;
		if (id !== null && state.sources.get(id) === configuration) state.sources.delete(id);

		// Clear each pairing when WIC removes either element of the pair.
		if (configuration.kind === 'cloner') {
			const cloner = state.cloners.get(element);
			for (const remover of cloner?.removers ?? []) {
				remover.cloner = null;
				if (!elements.has(remover.element)) {
					applyProvidedState(remover, 'locked', false);
					applyProvidedState(remover, 'frozen', false);
					const { originalValue, resolvedValue } = remover.attributes.get('for')!;
					diagnostics.error({
						source: remover.element, attributeName: 'for', attributeValue: originalValue,
						offendingPart: resolvedValue, reason: 'The paired wic-cloner was removed.',
					});
					remover.element.classList.add('error');
				}
			}
			state.pendingLimitChecks.delete(configuration);
			state.cloners.delete(element);
		} else if (configuration.kind === 'cloner-remover' && configuration.cloner) {
			state.cloners.get(configuration.cloner)?.removers.delete(configuration);
		} else if (configuration.kind === 'increment') {
			removeIncrement(state, configuration);
		} else if (configuration.kind === 'decrement') {
			removeDecrement(state, configuration);
		} else if (configuration.kind === 'roll') {
			removeRoll(state, configuration, elements);
		} else if (configuration.kind === 'reroll') {
			removeReroll(state, configuration);
		}
		// Disposing the element's reactive behavior also withdraws its active counter contributions.
		configuration.disposeReactivity?.();
	}

	// Detach whole subtrees. A candidate whose parent is already part of the removal goes with that parent.
	for (const element of removalRoots) {
		if (!element.parentElement || !elements.has(element.parentElement)) element.remove();
	}
	removeSummaryElements(state, elements);

	// Forget locations WIC just removed, then refresh placement errors and the unfrozen controls' locks.
	// The next cloner click can resolve its location again.
	for (const cloner of state.cloners.values()) {
		const { locationTarget } = cloner.configuration;
		if (locationTarget && elements.has(locationTarget)) cloner.configuration.locationTarget = null;
		updateClonerAvailability(state, cloner);
		updateRemoverLocks(cloner);
		publishPairedShows(state, cloner.configuration.element, cloner.roots.size);
	}
	applyRemovedShowTargets(state, removedShowTargets);
}
