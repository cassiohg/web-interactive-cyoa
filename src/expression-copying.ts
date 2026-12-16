import type { AnyExpression } from 'jse-eval';
import type {
	CapturedAttribute, ConfigurationKind, ResolvedConfiguration, ResolvedListEntry, WicElementConfiguration,
} from './configuration-data';
import type { ConfigurationDefinition, CopyReference, ExpressionParts } from './configuration-reading';
import { DEFAULT_DYNAMIC_PARAMETERS, substituteParameterValue, type ScopeContext } from './configuration-scopes';
import { diagnostics } from './diagnostics';
import { parseListLabel } from './label-validation';
import { parseConfigurationExpression } from './expression-parsing';

const COPY_FORMAT_DESCRIPTIONS: Record<ConfigurationKind, string> = {
	expression: 'an expression',
	contributions: 'a list of counter contributions',
	groups: 'a list of mutual exclusion groups',
	colors: 'a colors list',
};

/** A validated operand shared by callers within the same scope. */
export interface ExpandedExpression {
	readonly kind: 'expression';
	readonly parts: readonly (string | ExpandedExpression)[];
	readonly expression: AnyExpression;
	/** Complete text cached on publication. Parsing uses temporary text for source-only dependencies. */
	text?: string;
}

interface ExpandedEntry {
	readonly kind: 'entry';
	readonly label: string;
	readonly labelText: string;
	readonly expression: ExpandedExpression | null;
}

/** Nested lists retain shared entry sequences; only final receivers need a winning-label map. */
export interface ExpandedList {
	readonly kind: Exclude<ConfigurationKind, 'expression'>;
	readonly parts: readonly (ExpandedEntry | ExpandedList)[];
}

type ExpandedConfiguration = ExpandedExpression | ExpandedList;
interface Source {
	readonly configuration: WicElementConfiguration;
	readonly name: string;
	readonly attribute: CapturedAttribute;
	readonly definition: ConfigurationDefinition;
}
interface LinkedTarget {
	readonly id: string;
	readonly name: string;
	readonly source?: Source;
	readonly reason?: string;
}
interface Edge {
	readonly reference: CopyReference;
	readonly link: LinkedTarget;
	readonly target?: ResolutionNode;
	invalid: boolean;
}
interface ResolutionNode {
	readonly source: Source;
	readonly scope: ScopeContext;
	readonly edges: Map<CopyReference, Edge>;
	readonly incoming: ResolutionNode[];
	component?: number;
	result?: ExpandedConfiguration | null;
	failure?: string;
}

/** Lists every copy occurrence and its required target format without parsing or rewriting source definitions. */
function* references(definition: ConfigurationDefinition): Generator<readonly [CopyReference, ConfigurationKind]> {
	function* expression(parts: ExpressionParts): Generator<readonly [CopyReference, ConfigurationKind]> {
		for (const part of parts.segments) if (typeof part !== 'string') yield [part, 'expression'];
	}
	if (definition.kind === 'expression') {
		if (definition.parts) yield* expression(definition.parts);
	} else {
		for (const item of definition.items) {
			if (item.kind === 'copy') yield [item.reference, definition.kind];
			else if (item.expression) yield* expression(item.expression);
		}
	}
}

/** Returns dependency-first DFS order without putting copy-chain depth on the JavaScript call stack. */
function finishingOrder(nodes: readonly ResolutionNode[]): ResolutionNode[] {
	const seen = new Set<ResolutionNode>();
	const order: ResolutionNode[] = [];
	for (const root of nodes) {
		if (seen.has(root)) continue;
		seen.add(root);
		const stack = [{ node: root, edges: root.edges.values() }];
		while (stack.length) {
			const frame = stack[stack.length - 1]!;
			const next = frame.edges.next();
			if (next.done) {
				order.push(frame.node);
				stack.pop();
			} else if (next.value.target && !seen.has(next.value.target)) {
				seen.add(next.value.target);
				stack.push({ node: next.value.target, edges: next.value.target.edges.values() });
			}
		}
	}
	return order;
}

/** Finds a concrete return path for a cyclic edge so diagnostics describe actual calls, not an arbitrary component order. */
function cyclePath(from: ResolutionNode, target: ResolutionNode): ResolutionNode[] {
	const parents = new Map<ResolutionNode, ResolutionNode | null>([[target, null]]);
	const pending = [target];
	for (let index = 0; index < pending.length && !parents.has(from); index++) {
		const node = pending[index]!;
		for (const { target: next } of node.edges.values()) {
			if (!next || next.component !== from.component || parents.has(next)) continue;
			parents.set(next, node);
			pending.push(next);
		}
	}
	const path: ResolutionNode[] = [];
	for (let node: ResolutionNode | null = from; node; node = parents.get(node) ?? null) path.push(node);
	return [from, ...path.reverse()];
}

/**
 * Links and resolves all configurations requested by this initialization batch.
 * The registry may retain earlier definitions; links, cyclic edges and completed results are fresh for every batch.
 * @param registry Saved configurations indexed by final HTML ID, including ineligible copy targets.
 * @param receivers Configurations whose local results are being initialized.
 * @param parameters Saved substitution strings shared with this batch's traversal.
 * @returns A lookup of completed shared results by source attribute and receiving scope.
 */
export function createCopyResolutionBatch(
	registry: ReadonlyMap<string, WicElementConfiguration>,
	receivers: readonly WicElementConfiguration[],
	parameters = DEFAULT_DYNAMIC_PARAMETERS,
) {
	const sources = new Map<CapturedAttribute, Source>();
	const contexts = new Map<CapturedAttribute, Map<ScopeContext, ResolutionNode>>();
	const nodes: ResolutionNode[] = [];
	const fixedLinks = new Map<CopyReference, LinkedTarget>();
	const scopedLinks = new Map<CopyReference, Map<ScopeContext, LinkedTarget>>();

	function sourceFor(configuration: WicElementConfiguration, name: string, attribute: CapturedAttribute): Source | undefined {
		if (!attribute.definition) return;
		let source = sources.get(attribute);
		if (!source) {
			source = { configuration, name, attribute, definition: attribute.definition };
			sources.set(attribute, source);
		}
		return source;
	}

	function nodeFor(source: Source, scope: ScopeContext): ResolutionNode {
		let byScope = contexts.get(source.attribute);
		if (!byScope) contexts.set(source.attribute, byScope = new Map());
		let node = byScope.get(scope);
		if (!node) {
			node = { source, scope, edges: new Map(), incoming: [] };
			byScope.set(scope, node);
			nodes.push(node);
		}
		return node;
	}

	function label(node: ResolutionNode): string {
		return `${node.source.configuration.id ?? node.source.configuration.element.localName}.${node.source.name}`;
	}

	function report(node: ResolutionNode, reason: string, reference?: CopyReference, details?: unknown): void {
		diagnostics.error({
			source: node.source.configuration.element, attributeName: node.source.name,
			attributeValue: node.source.attribute.originalValue, offendingPart: reference?.text,
			reason, details,
		});
	}

	function bind(text: string, node: ResolutionNode): string {
		return substituteParameterValue(text, node.scope, node.source.configuration.element, node.source.name,
			node.source.attribute.originalValue, parameters);
	}

	function link(reference: CopyReference, node: ResolutionNode): LinkedTarget {
		const { scope, index } = parameters.strings;
		const dynamic = reference.id.includes(scope) || reference.attribute.includes(scope)
			|| reference.id.includes(index) || reference.attribute.includes(index);
		const cache = fixedLinks;
		if (dynamic) {
			let byScope = scopedLinks.get(reference);
			if (!byScope) scopedLinks.set(reference, byScope = new Map());
			const saved = byScope.get(node.scope);
			if (saved) return saved;
		} else {
			const saved = cache.get(reference);
			if (saved) return saved;
		}
		const id = dynamic ? bind(reference.id, node) : reference.id;
		const name = (dynamic ? bind(reference.attribute, node) : reference.attribute)
			.replace(/[A-Z]/g, character => character.toLowerCase());

		// The saved record already identifies the winning attribute. Only an instance can supply a deferred value.
		const configuration = registry.get(id);
		const attribute = configuration?.attributes.get(name);
		const source = configuration && attribute && sourceFor(configuration, name, attribute);
		const reason = !configuration ? 'Copy target is missing.' :
			!attribute ? 'Copy target attribute is missing.' :
			attribute.deferred ? 'The template attribute requires argument substitution during instance expansion.' :
			!source ? 'Copy target definition is invalid or is not a configuration.' :
			source.definition.kind === 'expression' && !source.definition.parts
				? 'The copy target supplies no expression.' : undefined;
		const result = { id, name, source, reason };
		if (dynamic) scopedLinks.get(reference)!.set(node.scope, result);
		else cache.set(reference, result);
		return result;
	}

	// Discover only source/context combinations reachable from this batch's receivers, allowing forward references.
	for (const configuration of receivers) {
		for (const [name, attribute] of configuration.attributes) {
			const source = sourceFor(configuration, name, attribute);
			if (source) nodeFor(source, configuration.scope);
		}
	}
	for (let index = 0; index < nodes.length; index++) {
		const node = nodes[index]!;
		for (const [reference, expected] of references(node.source.definition)) {
			const linked = link(reference, node);
			const reason = linked.reason ?? (expected !== 'expression' && !linked.source!.configuration.copyable
				? 'Copy target is not an eligible source.'
				: linked.source!.definition.kind !== expected
					? `The copy target has an incompatible format. Expected ${COPY_FORMAT_DESCRIPTIONS[expected]}.` : undefined);
			const target = reason ? undefined : nodeFor(linked.source!, node.scope);
			const edge = { reference, link: linked, target, invalid: !!reason };
			node.edges.set(reference, edge);
			if (target) target.incoming.push(node);
			if (reason) report(node, `${reason} (${linked.id}.${linked.name})`, reference,
				{ id: linked.id, attribute: linked.name, expected: COPY_FORMAT_DESCRIPTIONS[expected] });
		}
	}

	// Kosaraju's reverse walk groups every cyclic call before any partially surviving list can enter the cache.
	const order = finishingOrder(nodes);
	let component = 0;
	for (let index = order.length - 1; index >= 0; index--) {
		const root = order[index]!;
		if (root.component !== undefined) continue;
		root.component = component;
		const pending = [root];
		while (pending.length) {
			for (const incoming of pending.pop()!.incoming) {
				if (incoming.component !== undefined) continue;
				incoming.component = component;
				pending.push(incoming);
			}
		}
		component++;
	}
	for (const node of nodes) {
		for (const edge of node.edges.values()) {
			if (!edge.target || edge.target.component !== node.component) continue;
			edge.invalid = true;
			const cycle = cyclePath(node, edge.target).map(label);
			report(node, `Copy cycle: ${cycle.join(' -> ')}`, edge.reference,
				{ id: edge.link.id, attribute: edge.link.name, cycle });
		}
	}

	function follow(reference: CopyReference, node: ResolutionNode): ExpandedConfiguration | null {
		const edge = node.edges.get(reference)!;
		if (edge.invalid) {
			node.failure ??= `${label(node)} -> ${edge.link.id}.${edge.link.name}: failed copy`;
			return null;
		}
		const target = edge.target!;
		if (!target.result) {
			const targetFailure = target.failure ?? label(target);
			// Include this configuration in the failure path passed to its callers.
			node.failure = `${label(node)} -> ${targetFailure}`;
			report(node, `Copy target expression is invalid for this receiver: ${targetFailure}`, reference,
				{ id: edge.link.id, attribute: edge.link.name });
			return null;
		}
		return target.result;
	}

	function expression(
		parts: ExpressionParts, node: ResolutionNode, offendingPart = node.source.definition.text,
	): ExpandedExpression | null {
		const operands: (string | ExpandedExpression)[] = [];
		let valid = true;
		for (const part of parts.segments) {
			if (typeof part === 'string') operands.push(part);
			else {
				const target = follow(part, node);
				if (target?.kind === 'expression') operands.push('(', target, ')');
				else valid = false;
			}
		}
		if (!valid) return null;

		let substituted = false;
		const bound = operands.map(part => {
			if (typeof part !== 'string') return part;
			const value = bind(part, node);
			substituted ||= value !== part;
			return value;
		});
		// A saved tree already represents the final expression if binding left the text unchanged.
		if (parts.checked && !substituted) return { kind: 'expression', parts: bound, expression: parts.checked };

		const parsed = parseConfigurationExpression(flattenExpressionParts(bound));
		if ('expression' in parsed) return { kind: 'expression', parts: bound, expression: parsed.expression };
		node.failure = `${label(node)}: ${parsed.reason}`;
		diagnostics.error({
			source: node.source.configuration.element, attributeName: node.source.name,
			attributeValue: node.source.attribute.originalValue, offendingPart,
			reason: parsed.reason,
			...(parsed.node && { details: { node: parsed.node } }),
		});
		return null;
	}

	// Dependencies finish first. Cyclic edges are already invalid, so surviving lists and expression operands are reusable.
	for (const node of order) {
		const definition = node.source.definition;
		if (definition.kind === 'expression') {
			node.result = definition.parts ? expression(definition.parts, node) : null;
			continue;
		}
		const parts: (ExpandedEntry | ExpandedList)[] = [];
		for (const item of definition.items) {
			if (item.kind === 'copy') {
				const target = follow(item.reference, node);
				if (target && target.kind !== 'expression') parts.push(target);
				continue;
			}
			const entry = {
				kind: 'entry' as const, labelText: bind(item.labelText, node), expressionText: item.expressionText,
				label: undefined as string | undefined,
			};
			if (!parseListLabel(definition.kind, entry, node.source.configuration.element, node.source.name,
				node.source.attribute)) continue;
			const separator = definition.kind === 'contributions' ? ' += ' : ': ';
			const value = item.expression
				? expression(item.expression, node, `${item.labelText}${separator}${item.expressionText}`) : null;
			if (item.expression && !value) continue;
			parts.push({ kind: 'entry', label: entry.label!, labelText: entry.labelText, expression: value });
		}
		node.result = { kind: definition.kind, parts };
	}

	return {
		/**
		 * Returns the same completed value to callers of this source in the same receiving scope.
		 * @param configuration Saved configuration reached during this batch's graph discovery.
		 * @param name Source configuration attribute name.
		 * @param scope Receiving scope, defaulting to the configuration's local context.
		 * @returns Shared completed result, or null for unavailable or rejected configurations.
		 */
		get(configuration: WicElementConfiguration, name: string, scope = configuration.scope): ExpandedConfiguration | null {
			const attribute = configuration.attributes.get(name);
			return attribute ? contexts.get(attribute)?.get(scope)?.result ?? null : null;
		},
	};
}

/** Flattens a complete expression without caching intermediate text on its dependencies. */
function flattenExpressionParts(parts: ExpandedExpression['parts']): string {
	const chunks: string[] = [];
	const pending = [parts[Symbol.iterator]()];
	while (pending.length) {
		const next = pending[pending.length - 1]!.next();
		if (next.done) pending.pop();
		else if (typeof next.value === 'string') chunks.push(next.value);
		else if (next.value.text !== undefined) chunks.push(next.value.text);
		else pending.push(next.value.parts[Symbol.iterator]());
	}
	return chunks.join('');
}

function expressionText(expression: ExpandedExpression): string {
	return expression.text ??= flattenExpressionParts(expression.parts);
}

/**
 * Materializes only a receiver's final expression or winning list entries from the shared resolution result.
 * @param result Completed expression/list graph, or null for a rejected or presence-only scalar.
 * @returns Final text and validated trees for later evaluation.
 */
export function materializeConfiguration(result: ExpandedConfiguration | null): ResolvedConfiguration | null {
	if (!result) return null;
	if (result.kind === 'expression') {
		return { kind: 'expression', expressionText: expressionText(result), expression: result.expression };
	}
	const winners = new Map<string, ExpandedEntry>();
	const visited = new Set<ExpandedList>([result]);
	const pending = [{ parts: result.parts, index: result.parts.length - 1 }];
	// Later occurrences win. Revisiting a shared earlier list cannot add a label missing from its later occurrence.
	while (pending.length) {
		const frame = pending[pending.length - 1]!;
		if (frame.index < 0) {
			pending.pop();
			continue;
		}
		const part = frame.parts[frame.index--]!;
		if (part.kind === 'entry') {
			if (!winners.has(part.label)) winners.set(part.label, part);
		} else if (!visited.has(part)) {
			visited.add(part);
			const parts = part.parts;
			pending.push({ parts, index: parts.length - 1 });
		}
	}
	const items: ResolvedListEntry[] = [];
	for (const entry of Array.from(winners.values()).reverse()) {
		items.push({ kind: 'entry', label: entry.label, labelText: entry.labelText,
			expressionText: entry.expression ? expressionText(entry.expression) : null,
			expression: entry.expression?.expression ?? null });
	}
	return { kind: result.kind, items };
}

/**
 * Serializes final records for retained HTML without inventing defaults or changing quoted label spelling.
 * @param result Final receiver configuration produced by materializeConfiguration.
 * @returns Accepted configuration text, or an empty string for a rejected scalar.
 */
export function serializeConfiguration(result: ResolvedConfiguration | null): string {
	if (!result) return '';
	if (result.kind === 'expression') return result.expressionText;
	const separator = result.kind === 'contributions' ? ' +=' : ':';
	return result.items.map(item => item.expressionText === null
		? item.labelText : `${item.labelText}${separator} ${item.expressionText}`).join('; ');
}
