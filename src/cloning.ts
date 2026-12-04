import { createSignal, flush, type Signal } from '@solidjs/signals';
import type { CapturedAttributes, WicElementConfiguration } from './configuration-data';
import { diagnostics } from './diagnostics';
import { isInDisplayCopy, unobserveDisplayCopies } from './display-copies';
import { ownedPickerExpansion, removePickerElements } from './picker';
import { activateReactivity, pauseReactivity, settleReactivity } from './reactivity';
import { removeSummaryElements } from './summary';
import { findSavedTemplate, type SavedTemplate } from './template-discovery';
import type { PreparationBatch } from './template-expansion';
import { getOptionalAttribute, querySavedSelector, rejectSavedAttribute } from './wic-elements-with-targets';
import { getWicState, type WicState } from './wic-state';

/** Expression-visible lock state for elements with a saved ID. */
interface LockState {
	state?: { readonly locked: boolean };
	setLocked?: (locked: boolean) => void;
}

interface ClonerSettings extends LockState {
	readonly kind: 'cloner';
	readonly template: SavedTemplate | null;
	limit: number | null;
	/** A cloner with both expressions uses this signal to pause and resume limit evaluation. */
	frozenSignal?: Signal<boolean>;
	readonly mode: 'child' | 'sibling';
	readonly order: 'before' | 'after';
	locationTarget: Element | null;
}

interface ClonerRemoverSettings extends LockState {
	readonly kind: 'cloner-remover';
	readonly order: 'first' | 'last';
	cloner: Element | null;
}

export type ClonerConfiguration = WicElementConfiguration & ClonerSettings;
export type ClonerRemoverConfiguration = WicElementConfiguration & ClonerRemoverSettings;

/** A prepared cloner and its retained clones in creation order. */
export interface Cloner {
	readonly configuration: ClonerConfiguration;
	/** The applied value is available to callbacks before Solid commits signal writes. */
	frozen: boolean;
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
	const template = attribute && findSavedTemplate(templates, attribute.resolvedValue);
	if (attribute && !template) {
		rejectSavedAttribute(element, 'template', attribute, 'The wic-cloner template attribute must name a saved template.');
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
 * @returns The effective order and an initially empty pairing.
 */
export function readClonerRemoverSettings(element: Element, attributes: CapturedAttributes): ClonerRemoverSettings {
	return {
		kind: 'cloner-remover',
		order: readAttributeChoice(element, attributes, 'order', 'last', 'first'),
		cloner: null,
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
	const attribute = getOptionalAttribute(configuration.attributes, 'location');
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
 * Resolves the remover's saved pairing against the named cloners in its document.
 * @param configuration The remover and its saved for attribute.
 * @param sources The saved element records indexed by ID.
 */
export function resolveClonerRemoverTarget(configuration: ClonerRemoverConfiguration, sources: WicState['sources']): void {
	const attribute = configuration.attributes.get('for');
	if (!attribute) return;
	const { element } = configuration;
	const target = sources.get(attribute.resolvedValue)?.element;
	if (target?.localName === 'wic-cloner' && isInDocument(target, element.ownerDocument)) {
		configuration.cloner = target;
	} else if (attribute.resolvedValue.trim()) {
		rejectSavedAttribute(element, 'for', attribute, 'The wic-cloner-remover for attribute must name a live wic-cloner.');
	}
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
	// Settling can change the cap or freeze state and can remove the clicked cloner with a clone.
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
		// WIC also restores clicks when an invalid location or a full cloner prevented insertion.
		state.clicksEnabled = true;
	}
}

/**
 * Removes the chosen retained clone and settles reactivity after cleanup.
 * @param state Shared state for the current page.
 * @param configuration The clicked remover's saved configuration.
 */
export function handleClonerRemoverClick(state: WicState, configuration: ClonerRemoverConfiguration): void {
	settleReactivity(state);
	if (state.preparedElements.get(configuration.element) !== configuration) return;
	const root = findCloneToRemove(state, configuration);
	if (!root) return;

	// WIC pauses once for the entire removal so surviving elements evaluate after all contributions are withdrawn.
	pauseReactivity();
	try {
		removeElements(state, [root]);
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
	// Register and lock each cloner before processing removers, which may appear earlier in the document.
	for (const configuration of cloners) {
		const cloner: Cloner = { configuration, roots: new Set(), removers: new Set(), frozen: false };
		state.cloners.set(configuration.element, cloner);
		initializeLockedState(configuration, false);
		configuration.element.classList.remove('frozen');
		updateClonerLock(state, cloner);
	}

	// Record each pairing and apply the initial lock so the cloner can update its removers later.
	for (const configuration of removers) {
		const cloner = configuration.cloner && state.cloners.get(configuration.cloner);
		cloner?.removers.add(configuration);
		initializeLockedState(configuration, true);
		applyLockedState(configuration, !cloner || cloner.roots.size === 0);
		configuration.element.classList.toggle('frozen', Boolean(cloner && cloner.frozen));
	}
}

/** Makes the cloner's or remover's lock readable by saved ID. */
function initializeLockedState(configuration: ClonerConfiguration | ClonerRemoverConfiguration, locked: boolean): void {
	if (configuration.id === null) return;
	const [readLocked, setLocked] = createSignal(locked, { name: `locked (#${configuration.id})` });
	configuration.state = { get locked() { return readLocked(); } };
	configuration.setLocked = setLocked;
}

/** Publishes the same lock value to expressions and the DOM. */
function applyLockedState(configuration: ClonerConfiguration | ClonerRemoverConfiguration, locked: boolean): void {
	configuration.setLocked?.(locked);
	configuration.element.classList.toggle('locked', locked);
}

/**
 * Applies a valid limit result to a cloner that is still unfrozen.
 * @param state Shared WIC state for checking placement and scheduling excess removal.
 * @param cloner The cloner that owns the expression.
 * @param limit Its accepted integer result.
 */
export function applyClonerLimit(state: WicState, cloner: Cloner, limit: number): void {
	cloner.configuration.limit = limit;
	updateClonerLock(state, cloner);
}

/**
 * Applies the cloner's freeze state and lets its limit resume when it becomes unfrozen.
 * @param state Shared WIC state for refreshing the cloner's lock and checking its cap.
 * @param cloner The cloner and its paired removers.
 * @param frozen The current result of the cloner's freeze expression, or its default on reset.
 */
export function applyClonerFrozen(state: WicState, cloner: Cloner, frozen: boolean): void {
	cloner.frozen = frozen;
	cloner.configuration.frozenSignal?.[1](frozen);
	cloner.configuration.element.classList.toggle('frozen', frozen);
	for (const remover of cloner.removers) remover.element.classList.toggle('frozen', frozen);
	// A frozen cap can already be below the count when the cloner becomes unfrozen.
	if (!frozen) updateClonerLock(state, cloner);
}

/**
 * Restores surviving cloners to their initial cap and freeze values before reactivation.
 * @param state The WIC lifetime whose clones have been removed by reset.
 */
export function resetCloners(state: WicState): void {
	state.pendingClonerLimitChecks.clear();
	for (const cloner of state.cloners.values()) {
		cloner.configuration.limit = null;
		applyClonerFrozen(state, cloner, false);
	}
}

/** An element adopted by another document can still be connected. Check both attachment and document identity. */
function isInDocument(element: Element, document: Document): boolean {
	return element.isConnected && element.ownerDocument === document;
}

/** Checks the node that would receive the clone at the connected location target. */
function insertionParent(state: WicState, locationTarget: Element, mode: ClonerConfiguration['mode']): Node | null {
	// Child mode inserts into the target. Sibling mode inserts into its parent, which may be a shadow root.
	const parent = mode === 'child' ? locationTarget : locationTarget.parentNode;
	// The document already has a root element. WIC also blocks insertion into a summary's mirror tree.
	if (!parent || parent.nodeType === 9 || isInDisplayCopy(parent, state.displayCopies.roots)) return null;
	return parent;
}

/** Queues one check per cloner for after Solid's current flush. */
function queueClonerLimitCheck(state: WicState, cloner: Cloner): void {
	state.pendingClonerLimitChecks.add(cloner);
	if (state.clonerLimitCheckScheduled) return;
	state.clonerLimitCheckScheduled = true;
	queueMicrotask(() => {
		try {
			if (getWicState() === state && state.pendingClonerLimitChecks.size) settleReactivity(state);
		} finally {
			state.clonerLimitCheckScheduled = false;
		}
	});
}

/**
 * Applies pending clone caps after ordinary reactivity has settled with evaluation enabled.
 * @param state The page whose pending cloners can remove excess clones.
 */
export function settleClonerLimits(state: WicState): void {
	const { pendingClonerLimitChecks } = state;
	// Deleting the current entry lets a subsequent flush queue a fresh check for the same cloner.
	for (const cloner of pendingClonerLimitChecks) {
		pendingClonerLimitChecks.delete(cloner);
		const { element, limit } = cloner.configuration;
		if (limit === null || cloner.frozen || state.cloners.get(element) !== cloner) continue;

		// Retain the oldest connected roots up to the cap. Detached roots remain available to a remover.
		const allowed = Math.max(0, limit);
		const excess: Element[] = [];
		let count = 0;
		for (const root of cloner.roots) {
			if (isInDocument(root, element.ownerDocument) && ++count > allowed) excess.push(root);
		}
		if (!excess.length) continue;
		removeElements(state, excess.reverse());
		flush();
	}
}

/** Uses the same template, placement, and limit checks to set the lock and return the available insertion parent. */
function updateClonerLock(state: WicState, cloner: Cloner, retryLocation = false): Node | null {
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
	const parent = template && target && insertionParent(state, target, mode);

	// Lock at the cap, and defer removal of any excess until the cap and freeze state settle.
	let count = 0;
	if (limit !== null) {
		for (const root of cloner.roots) if (isInDocument(root, element.ownerDocument)) count++;
		if (!cloner.frozen && count > Math.max(0, limit)) queueClonerLimitCheck(state, cloner);
	}
	const availableParent = parent && (limit === null || count < limit) ? parent : null;
	applyLockedState(configuration, !availableParent);
	return availableParent;
}

/** Each paired remover stays available while the cloner retains any clone. */
function updateRemoverLocks(cloner: Cloner): void {
	for (const remover of cloner.removers) applyLockedState(remover, cloner.roots.size === 0);
}

/**
 * Refreshes cloner locks when elements enter or leave the document. WIC retains clone records for later cleanup.
 * @param state Shared state containing the cloners whose locks depend on document attachment.
 * @param document The document containing their locations and clones.
 */
export function observeClonerLocks(state: WicState, document: Document): void {
	const MutationObserver = document.defaultView?.MutationObserver;
	if (!MutationObserver) return;
	const observer = new MutationObserver(records => {
		// Counter text and other non-element edits cannot affect target attachment or the clone limit.
		const changedElements = records.some(record =>
			Array.from(record.addedNodes).some(node => node.nodeType === 1) ||
			Array.from(record.removedNodes).some(node => node.nodeType === 1));
		// Check saved targets and live clone counts now. A later cloner click can retry a missing target's selector.
		if (changedElements) for (const cloner of state.cloners.values()) updateClonerLock(state, cloner);
	});
	observer.observe(document, { childList: true, subtree: true });
}

/** Inserts a fresh instance at the saved or retried location, ready for normal element initialization. */
function insertClone(state: WicState, cloner: Cloner): Element | undefined {
	const { configuration } = cloner;
	const { element, template, mode, order } = configuration;
	const document = element.ownerDocument;
	const parent = updateClonerLock(state, cloner, true);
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
		return clone;
	} catch (error) {
		applyLockedState(configuration, true);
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
	// Save the batch by root for cleanup, and add the root to its cloner's creation order before refreshing locks.
	state.clones.set(root, { cloner, configurations });
	cloner.roots.add(root);
	updateClonerLock(state, cloner);
	updateRemoverLocks(cloner);
}

/** Selects one retained clone by creation order, independent of later DOM movement. */
function findCloneToRemove(state: WicState, remover: ClonerRemoverConfiguration): Element | undefined {
	const cloner = remover.cloner && state.cloners.get(remover.cloner);
	if (!cloner || cloner.frozen) return;
	// Set iteration preserves creation order. Return the first entry directly or walk to the last entry.
	if (remover.order === 'first') return cloner.roots.values().next().value;
	let last: Element | undefined;
	for (const root of cloner.roots) last = root;
	return last;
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

		// Clear the pairing from the side WIC is removing. A surviving remover locks when its cloner goes away.
		if (configuration.kind === 'cloner') {
			const cloner = state.cloners.get(element);
			for (const remover of cloner?.removers ?? []) {
				remover.cloner = null;
				if (!elements.has(remover.element)) {
					applyLockedState(remover, true);
					remover.element.classList.remove('frozen');
				}
			}
			if (cloner) state.pendingClonerLimitChecks.delete(cloner);
			state.cloners.delete(element);
		} else if (configuration.kind === 'cloner-remover' && configuration.cloner) {
			state.cloners.get(configuration.cloner)?.removers.delete(configuration);
		}
		// Disposing the element's reactive behavior also withdraws its active counter contributions.
		configuration.disposeReactivity?.();
	}

	// Detach whole subtrees. A candidate whose parent is already part of the removal goes with that parent.
	for (const element of removalRoots) {
		if (!element.parentElement || !elements.has(element.parentElement)) element.remove();
	}
	removeSummaryElements(state, elements);

	// Forget locations WIC just removed and refresh cloner and remover locks.
	// The next cloner click can resolve its location again.
	for (const cloner of state.cloners.values()) {
		const { locationTarget } = cloner.configuration;
		if (locationTarget && elements.has(locationTarget)) cloner.configuration.locationTarget = null;
		updateClonerLock(state, cloner);
		updateRemoverLocks(cloner);
	}
}
