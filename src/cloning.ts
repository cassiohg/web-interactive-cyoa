import { untrack } from '@solidjs/signals';
import type { CapturedAttributes, ResolvedConfiguration, WicElementConfiguration } from './configuration-data';
import { diagnostics } from './diagnostics';
import { isInDisplayCopy, unobserveDisplayCopies } from './display-copies';
import { ownedPickerExpansion, removePickerElements } from './picker';
import { materializeConfiguration, type ExpandedExpression } from './expression-copying';
import { evaluateExpression } from './expression-evaluation';
import { activateReactivity, pauseReactivity } from './reactivity';
import { removeSummaryElements } from './summary';
import { findSavedTemplate, type SavedTemplate } from './template-discovery';
import type { PreparationBatch } from './template-expansion';
import { querySavedSelector, rejectSavedAttribute } from './wic-elements-with-targets';
import type { WicState } from './wic-state';

interface ClonerSettings {
	readonly kind: 'cloner';
	readonly template: SavedTemplate | null;
	limit: number | null;
	readonly mode: 'child' | 'sibling';
	readonly order: 'before' | 'after';
	locationTarget: Element | null;
}

interface ClonerRemoverSettings {
	readonly kind: 'cloner-remover';
	readonly order: 'first' | 'last';
	cloner: Element | null;
}

export type ClonerConfiguration = WicElementConfiguration & ClonerSettings;
export type ClonerRemoverConfiguration = WicElementConfiguration & ClonerRemoverSettings;

/** A prepared cloner and its retained clones in creation order. */
export interface Cloner {
	readonly configuration: ClonerConfiguration;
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
 * @returns Effective settings with the limit and location target awaiting initialization.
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
	const attribute = attributes.get(name);
	if (!attribute || attribute.resolvedValue === fallback) return fallback;
	if (attribute.resolvedValue === alternative) return alternative;
	rejectSavedAttribute(element, name, attribute,
		`The ${element.localName} ${name} attribute must be "${fallback}" or "${alternative}".`);
	return fallback;
}

/**
 * Evaluates a validated limit while reactive evaluation is paused and saves any accepted result.
 * @param configuration The cloner receiving the limit expression.
 * @param expanded The complete, validated expression in the cloner's scope.
 * @param context Shared counter totals and instance states available during preparation.
 */
export function evaluateClonerLimit(
	configuration: ClonerConfiguration, expanded: ExpandedExpression, context: WicState['expressionContext'],
): void {
	const attribute = configuration.attributes.get('limit')!;
	const resolved = materializeConfiguration(expanded) as Extract<ResolvedConfiguration, { kind: 'expression' }>;
	const diagnostic = {
		source: configuration.element, attributeName: 'limit', attributeValue: attribute.originalValue,
		offendingPart: resolved.expressionText,
	};
	const limit = untrack(() => evaluateExpression(resolved.expression, context, diagnostic));

	// A rejected expression must be discarded when WIC publishes the cloner's configuration.
	attribute.resolved = null;
	if (limit === undefined) return;
	if (typeof limit !== 'number' || !Number.isInteger(limit)) {
		diagnostics.error({ ...diagnostic, reason: 'The wic-cloner limit expression must return an integer.',
			details: { value: limit } });
		return;
	}
	configuration.limit = limit;
	attribute.resolved = resolved;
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
	} else {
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
	// The click listener can reach this handler once initialization has registered the cloner.
	const cloner = state.cloners.get(configuration.element)!;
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
		const cloner: Cloner = { configuration, roots: new Set(), removers: new Set() };
		state.cloners.set(configuration.element, cloner);
		updateClonerLock(state, cloner);
	}

	// Record each pairing and apply the initial lock so the cloner can update its removers later.
	for (const configuration of removers) {
		const cloner = configuration.cloner && state.cloners.get(configuration.cloner);
		cloner?.removers.add(configuration);
		configuration.element.classList.toggle('locked', !cloner || cloner.roots.size === 0);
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

function limitReached(cloner: Cloner): boolean {
	const { element, limit } = cloner.configuration;
	// An absent limit allows any number of clones. Zero and negative limits already apply to an empty cloner.
	if (limit === null) return false;
	if (limit <= 0) return true;

	// Count roots still in this document. The remover can still select detached roots from the same set.
	let count = 0;
	for (const root of cloner.roots) {
		if (isInDocument(root, element.ownerDocument) && ++count === limit) return true;
	}
	return false;
}

/** Uses the same template, placement, and limit checks to set the lock and return the available insertion parent. */
function updateClonerLock(state: WicState, cloner: Cloner, retryLocation = false): Node | null {
	const { configuration } = cloner;
	const { element, mode, template } = configuration;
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
	const availableParent = parent && !limitReached(cloner) ? parent : null;
	element.classList.toggle('locked', !availableParent);
	return availableParent;
}

/** Each paired remover stays available while the cloner retains any clone. */
function updateRemoverLocks(cloner: Cloner): void {
	for (const remover of cloner.removers) remover.element.classList.toggle('locked', cloner.roots.size === 0);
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
		element.classList.add('locked');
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
	if (!cloner) return;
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
		if (typeof configuration !== 'object') continue;
		// Delete the saved ID only when it still points to this record. A later source may use the same ID.
		const { id } = configuration;
		if (id !== null && state.sources.get(id) === configuration) state.sources.delete(id);

		// Clear the pairing from the side WIC is removing. A surviving remover locks when its cloner goes away.
		if (configuration.kind === 'cloner') {
			for (const remover of state.cloners.get(element)?.removers ?? []) {
				remover.cloner = null;
				if (!elements.has(remover.element)) remover.element.classList.add('locked');
			}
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
