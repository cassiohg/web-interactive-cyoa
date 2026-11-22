import { diagnostics } from './diagnostics';
import {
	findClonerLocation, type ClonerConfiguration, type ClonerRemoverConfiguration, type WicElementWithTargets,
} from './provided-elements-references-validation';
import { activateReactivity, pauseReactivity } from './reactivity';
import type { PreparationBatch } from './template-expansion';
import type { WicState } from './wic-state';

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
 * Registers new controls after all references in their batch have been resolved.
 * @param state Shared state for the current page.
 * @param controls The batch of elements with resolved target references.
 */
export function initializeClonerControls(state: WicState, controls: ReadonlyMap<Element, WicElementWithTargets>): void {
	// Register all cloners first so a remover can find its paired cloner even when it appears earlier in the document.
	for (const configuration of controls.values()) {
		if (configuration.kind === 'cloner') {
			state.cloners.set(configuration.element, { configuration, roots: new Set(), removers: new Set() });
		}
	}

	// Apply the initial locks and record each pairing so the cloner can update its removers later.
	for (const configuration of controls.values()) {
		if (configuration.kind === 'cloner') updateClonerLock(state, state.cloners.get(configuration.element)!);
		if (configuration.kind !== 'cloner-remover') continue;
		const cloner = configuration.cloner && state.cloners.get(configuration.cloner);
		cloner?.removers.add(configuration);
		configuration.element.classList.toggle('locked', !cloner || cloner.roots.size === 0);
	}
}

/** An element adopted by another document can still be connected. Check both attachment and document identity. */
function isInDocument(element: Element, document: Document): boolean {
	return element.isConnected && element.ownerDocument === document;
}

/** Uses WIC's prepared records to recognize a summary. */
function isSummary(state: WicState, element: Element | null): boolean {
	const configuration = element ? state.preparedElements.get(element) : undefined;
	return typeof configuration === 'object' && configuration.kind === 'summary';
}

/** Checks the node that receives the insertion, including a shadow root used as a sibling's parent. */
function isInSummaryShadowTree(state: WicState, parent: Node): boolean {
	// Follow shadow hosts outward so an insertion in a nested shadow tree is also checked against its enclosing summary.
	for (let root = parent.getRootNode(); 'host' in root;) {
		const { host } = root as ShadowRoot;
		// Summary mirror hosts are appended after traversal and therefore have no prepared record.
		if (!state.preparedElements.has(host) && isSummary(state, host.parentElement)) return true;
		root = host.getRootNode();
	}
	return false;
}

/** Checks the node that would receive the clone at the connected location target. */
function insertionParent(state: WicState, locationTarget: Element, mode: ClonerConfiguration['mode']): Node | null {
	// Child mode inserts into the target. Sibling mode inserts into its parent, which may be a shadow root.
	const parent = mode === 'child' ? locationTarget : locationTarget.parentNode;
	// The document already has a root element. WIC also blocks insertion into a summary's mirror tree.
	if (!parent || parent.nodeType === 9 || isInSummaryShadowTree(state, parent)) return null;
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
			target = findClonerLocation(configuration);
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
	}

	// Remove clone ownership and saved preparation records before updating the remaining controls.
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

	// Forget locations WIC just removed and refresh surviving controls. The next cloner click can resolve its location again.
	for (const cloner of state.cloners.values()) {
		const { locationTarget } = cloner.configuration;
		if (locationTarget && elements.has(locationTarget)) cloner.configuration.locationTarget = null;
		updateClonerLock(state, cloner);
		updateRemoverLocks(cloner);
	}
}
