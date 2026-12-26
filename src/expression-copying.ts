import type { CapturedAttribute, WicElementConfiguration } from './configuration-data';
import { readConfiguration } from './configuration-reading';
import {
	DEFAULT_DYNAMIC_PARAMETERS, substituteParameterValue, type DynamicParameters, type ScopeContext,
} from './configuration-scopes';
import { diagnostics } from './diagnostics';
import { QUOTED_STRING_PATTERN, readQuotedString } from './label-validation';
import { substituteTemplateArguments } from './template-arguments';

// Quoted text stays literal. Within an address, only quoted names can contain address or list delimiters.
const COPY_FIELD = String.raw`(?:\s*${QUOTED_STRING_PATTERN}\s*|[^{}:;'"]+)`;
const INVALID_COPY_ADDRESS = 'Expected a copy address with an ID and an attribute name separated by one unquoted colon.';
const TOKENS = new RegExp([
	QUOTED_STRING_PATTERN,
	String.raw`["'][\s\S]*$`,
	String.raw`\{(?<id>${COPY_FIELD}):(?<attribute>${COPY_FIELD})\}`,
	String.raw`(?<malformed>\{)`,
].join('|'), 'gu');
const INVALID_HTML_ATTRIBUTE_CHARACTER = /[ "'>/=\p{Cc}\p{Cs}\p{Noncharacter_Code_Point}]/u;

/** One incoming string in the original receiver's scopes. Only successful text can be shared before arguments. */
interface ResolutionNode {
	readonly source: WicElementConfiguration;
	readonly name: string;
	readonly attribute: CapturedAttribute;
	readonly scope: ScopeContext;
	readonly parts: (string | Copy)[];
	readonly incoming: ResolutionNode[];
	component?: number;
	text?: string;
}

interface Copy {
	readonly text: string;
	id?: string;
	attribute?: string;
	target?: ResolutionNode;
	failure?: string;
	cyclic?: true;
}

function label(node: ResolutionNode): string {
	return (node.source.id ?? node.source.element.localName) + '.' + node.name;
}

/** Consume a closed malformed address. If it is unclosed, leave subsequent list items available to the receiver. */
function invalidAddressEnd(text: string, start: number): number {
	let depth = 1;
	let quote: string | undefined;
	let separator: number | undefined;
	for (let i = start; i < text.length; i++) {
		const character = text[i];
		if (quote) {
			if (character === '\\') i++;
			else if (character === quote) quote = undefined;
		} else if (character === '"' || character === "'") quote = character;
		else if (character === ';') separator ??= i;
		else if (character === '{') depth++;
		else if (character === '}' && --depth === 0) return i + 1;
	}
	return separator ?? text.length;
}

/** Decode quoted names before substituting their parameters, without rescanning inserted delimiters. */
function readCopyAddress(text: string, id: string, attribute: string, bind: (value: string) => string): Copy {
	id = id.trim();
	attribute = attribute.trim();
	if (!id || !attribute) return { text, failure: INVALID_COPY_ADDRESS };
	try {
		if (id[0] === '"' || id[0] === "'") id = readQuotedString(id);
		if (attribute[0] === '"' || attribute[0] === "'") attribute = readQuotedString(attribute);
	} catch {
		return { text, failure: 'Invalid quoted string in copy address.' };
	}
	id = bind(id);
	attribute = bind(attribute).replace(/[A-Z]/g, character => character.toLowerCase());
	const copy: Copy = { text, id, attribute };
	if (!attribute || INVALID_HTML_ATTRIBUTE_CHARACTER.test(attribute)) {
		copy.failure = 'Invalid HTML attribute name in copy address.';
	}
	return copy;
}

/** Only address fields need dynamic substitution before the receiver assembles its text. */
function readParts(node: ResolutionNode, parameters: DynamicParameters): void {
	const { originalValue } = node.attribute;
	const bind = (value: string) => substituteParameterValue(
		value, node.scope, node.source.element, node.name, originalValue, parameters,
	);
	let start = 0;
	if (originalValue.includes('{')) {
		for (const match of originalValue.matchAll(TOKENS)) {
			const { id, attribute, malformed } = match.groups!;
			if (match.index < start || (id === undefined && !malformed)) continue;
			if (match.index > start) node.parts.push(originalValue.slice(start, match.index));
			start = match.index + match[0].length;
			if (malformed) {
				start = invalidAddressEnd(originalValue, start);
				node.parts.push({ text: originalValue.slice(match.index, start), failure: INVALID_COPY_ADDRESS });
			} else {
				node.parts.push(readCopyAddress(match[0], id!, attribute!, bind));
			}
		}
	}
	if (start < originalValue.length) node.parts.push(originalValue.slice(start));
}

/** Returns dependency-first DFS order without putting copy-chain depth on the JavaScript call stack. */
function finishingOrder(nodes: readonly ResolutionNode[]): ResolutionNode[] {
	const seen = new Set<ResolutionNode>();
	const order: ResolutionNode[] = [];
	for (const root of nodes) {
		if (seen.has(root)) continue;
		seen.add(root);
		const stack = [{ node: root, index: 0 }];
		while (stack.length) {
			const frame = stack[stack.length - 1]!;
			const part = frame.node.parts[frame.index++];
			if (part === undefined) {
				order.push(frame.node);
				stack.pop();
			} else if (typeof part !== 'string' && part.target && !seen.has(part.target)) {
				seen.add(part.target);
				stack.push({ node: part.target, index: 0 });
			}
		}
	}
	return order;
}

/** Find an actual return path for each cyclic copy, including overlapping cycles. */
function cyclePath(from: ResolutionNode, target: ResolutionNode): string[] {
	const parents = new Map<ResolutionNode, ResolutionNode | null>([[target, null]]);
	const pending = [target];
	for (let index = 0; index < pending.length && !parents.has(from); index++) {
		const node = pending[index]!;
		for (const part of node.parts) {
			if (typeof part === 'string') continue;
			const next = part.target;
			if (!next || next.component !== from.component || parents.has(next)) continue;
			parents.set(next, node);
			pending.push(next);
		}
	}
	const path: string[] = [];
	for (let node: ResolutionNode | null = from; node; node = parents.get(node) ?? null) path.push(label(node));
	return [label(from), ...path.reverse()];
}

/** Identify all cycle participants before any caller can reuse a partially expanded string. */
function markCycles(order: readonly ResolutionNode[]): void {
	// Walking incoming links in reverse finishing order groups mutually reachable attributes.
	for (let index = order.length - 1; index >= 0; index--) {
		const root = order[index]!;
		if (root.component !== undefined) continue;
		root.component = index;
		const pending = [root];
		while (pending.length) {
			for (const incoming of pending.pop()!.incoming) {
				if (incoming.component !== undefined) continue;
				incoming.component = index;
				pending.push(incoming);
			}
		}
	}
	for (const node of order) {
		for (const part of node.parts) {
			if (typeof part === 'string' || !part.target || part.target.component !== node.component) continue;
			part.cyclic = true;
		}
	}
}

/** Save complete successes only. Failed paths need each receiver's chain and exact marker positions. */
function assembleText(node: ResolutionNode): void {
	let text = '';
	for (const part of node.parts) {
		if (typeof part === 'string') text += part;
		else if (part.failure || part.cyclic || part.target?.text === undefined) return;
		else text += part.target.text;
	}
	node.text = text;
}

/** Each boundary in the result marks one failed copy. No designer string can create or consume a boundary. */
function expandWithFailures(root: ResolutionNode): string[] {
	const result: string[] = [];
	let text = '';
	const stack = [{ node: root, index: 0 }];
	while (stack.length) {
		const frame = stack[stack.length - 1]!;
		const { node } = frame;
		const part = node.parts[frame.index++];
		if (part === undefined) stack.pop();
		else if (typeof part === 'string') text += part;
		else if (part.failure || part.cyclic) {
			// A long cycle can involve thousands of unused clipboard strings. Trace only the copies we report.
			const cycle = part.cyclic ? cyclePath(node, part.target!) : undefined;
			const chain = stack.map(entry => label(entry.node));
			if (cycle) {
				for (let i = 1; i < cycle.length; i++) chain.push(cycle[i]!);
			} else if (part.id !== undefined) chain.push(part.id + '.' + part.attribute);
			diagnostics.error({
				source: node.source.element, attributeName: node.name, attributeValue: node.attribute.originalValue,
				offendingPart: part.text, reason: cycle ? 'Copy cycle: ' + cycle.join(' -> ') : part.failure!,
				details: { id: part.id, attribute: part.attribute, chain, cycle },
			});
			result.push(text);
			text = '';
		} else if (part.target!.text !== undefined) text += part.target!.text;
		else stack.push({ node: part.target!, index: 0 });
	}
	result.push(text);
	return result;
}

/** Apply arguments only to the receiver's assembled text, including words supplied by copies. */
function prepareReceiver(
	source: WicElementConfiguration, name: string, attribute: CapturedAttribute,
	parameters: DynamicParameters, node?: ResolutionNode,
): void {
	const value = node ? node.text ?? expandWithFailures(node) : attribute.originalValue;
	const passes = attribute.templateArguments;
	if (passes) delete attribute.templateArguments;
	const position = typeof value === 'string' ? undefined : { quote: '', escaped: false, expression: false };

	// A successful copy or argument can join two runs. Each failed copy keeps the adjacent matches separate.
	function apply(text: string): string {
		if (passes) {
			for (const { matcher, values } of passes) text = substituteTemplateArguments(text, matcher, values);
		}
		return substituteParameterValue(text, source.scope, source.element, name, attribute.originalValue,
			parameters, attribute.kind, position);
	}
	readConfiguration(source.element, name, attribute, typeof value === 'string' ? apply(value) : value.map(apply));
}

/**
 * Expands saved strings, then validates just the expressions and lists used by the current receivers.
 * @param registry All available sources, including saved templates, clipboards and earlier instances.
 * @param receivers Elements initialized together after traversal has assigned their final IDs.
 * @param parameters Substitution strings shared with traversal.
 * @returns Nothing. Each receiver retains its own accepted configuration for publication and evaluation.
 */
export function resolveConfigurationCopies(
	registry: ReadonlyMap<string, WicElementConfiguration>,
	receivers: readonly WicElementConfiguration[],
	parameters = DEFAULT_DYNAMIC_PARAMETERS,
): void {
	const contexts = new Map<CapturedAttribute, Map<ScopeContext, ResolutionNode>>();
	const nodes: ResolutionNode[] = [];

	// A source's address and copied text depend on the original receiver's scope, independently of template arguments.
	function nodeFor(
		source: WicElementConfiguration, name: string, attribute: CapturedAttribute, scope: ScopeContext,
	): ResolutionNode {
		let byScope = contexts.get(attribute);
		if (!byScope) contexts.set(attribute, byScope = new Map());
		let node = byScope.get(scope);
		if (!node) {
			node = { source, name, attribute, scope, parts: [], incoming: [] };
			byScope.set(scope, node);
			nodes.push(node);
		}
		return node;
	}

	// A locally discarded attribute can still enter the graph when another receiver copies its saved string.
	for (const receiver of receivers) {
		for (const [name, attribute] of receiver.attributes) {
			if (!attribute.kind || attribute.rejected) continue;
			if (attribute.originalValue.includes('{')) nodeFor(receiver, name, attribute, receiver.scope);
		}
	}
	for (const node of nodes) {
		readParts(node, parameters);
		for (const copy of node.parts) {
			if (typeof copy === 'string' || copy.failure) continue;
			const target = registry.get(copy.id!);
			const name = copy.attribute!;
			const attribute = target?.attributes.get(name);
			if (!target || !attribute) {
				const reason = !target ? 'Copy target is missing.' : 'Copy target attribute is missing.';
				copy.failure = reason + ' (' + copy.id + '.' + name + ')';
				continue;
			}
			copy.target = nodeFor(target, name, attribute, node.scope);
			copy.target.incoming.push(node);
		}
	}

	// The complete graph allows forward references and makes cycle rejection independent of receiver order.
	const order = finishingOrder(nodes);
	markCycles(order);
	for (const node of order) assembleText(node);
	for (const receiver of receivers) {
		for (const [name, attribute] of receiver.attributes) {
			if (!attribute.kind || attribute.rejected) continue;
			const node = contexts.get(attribute)?.get(receiver.scope);
			prepareReceiver(receiver, name, attribute, parameters, node);
		}
	}
}
