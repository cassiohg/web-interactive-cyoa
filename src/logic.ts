import { parseQueryValue, type ActionExpression, type QueryExpression } from './queries';

/** Validated queries, with contributions present only in shared declarations or the combined instance configuration. */
export type LogicDeclaration = {
	selected?: CounterContributions;
	selectable?: QueryExpression;
	hide?: QueryExpression;
	lock?: QueryExpression;
	select?: QueryExpression;
};

/** Surviving declarations, or undefined when an attribute is absent or cannot be decoded. */
export type LogicResult = LogicDeclaration | undefined;

/** The string name that uniquely identifies a counter. */
export type CounterLabel = string;

/** A finite numeric value or another counter label whose current value supplies the contribution. */
export type CounterContribution = number | CounterLabel;

/** Counter contributions keyed by the counter label that receives each value. */
export type CounterContributions = Record<CounterLabel, CounterContribution>;

/** Query attributes; data-common also accepts selected counter contributions for descendants to inherit. */
type LogicAttribute = 'data-logic' | 'data-common';

/** A decoded JSON object whose field values have not yet been validated. */
type JsonAttributeResult = Record<string, unknown> | undefined;

/** Ancestor attributes may be cached individually before their owner's full configuration is initialized. */
type InitialConfiguration = {
	dataCommon?: LogicResult;
	dataLogic?: LogicResult;
	selected?: CounterContributions;
	effectiveLogic?: LogicResult;
};

/** A contribution's authored element and field path, preserved through inheritance for dependency diagnostics. */
type CounterContributionOrigin = { instance: HTMLElement; path: string };

const QUERY_FIELDS = ['selectable', 'hide', 'lock', 'select'] as const;
const LOGIC_FIELDS: readonly string[] = QUERY_FIELDS;
type QueryField = typeof QUERY_FIELDS[number];

// These page-lifetime definitions are retained independently of mutable instance state.
const initialConfigurations = new Map<HTMLElement, InitialConfiguration>();

// Cache each element's first diagnostic description independently of its parsed logic.
const elementDescriptions = new WeakMap<HTMLElement, string>();

// Merged contributions retain their authored locations without adding metadata to the saved declaration format.
const counterContributionOrigins = new WeakMap<
	CounterContributions,
	ReadonlyMap<CounterLabel, CounterContributionOrigin>
>();

/**
 * Saves validated attributes and effective logic once, then reuses that configuration without reading the DOM again.
 * Implements `docs/design/logic-configuration.md#logic-attributes-and-inheritance`,
 * `docs/design/logic-configuration.md#counter-contributions`,
 * and `docs/design/logic-configuration.md#query-expressions`.
 *
 * @param instance - The expanded element whose attributes already include template defaults.
 * @param instances - All expanded WIC instances, used to recognize sources independently of cached declarations.
 * @returns Saved queries and counter contributions, or undefined when both attributes are absent or unusable.
 * Errors are logged and skipped. Call validateCounterDependencies() after initializing every instance to reject
 * indirect cycles, as described in `docs/design/logic-configuration.md#counter-dependency-validation`.
 */
export function initializeLogic(
	instance: HTMLElement,
	instances: ReadonlySet<HTMLElement>,
): LogicResult {
	// A saved undefined is complete too; invalid or absent attributes must not trigger another read.
	const configuration = getInitialConfiguration(instance);
	if (Object.hasOwn(configuration, 'effectiveLogic')) return configuration.effectiveLogic;

	// Process each attribute independently so unusable shared declarations cannot discard valid local logic.
	readDataCommonAttribute(instance, instances);
	const local = readDataLogicAttribute(instance, 'data-logic', instances);
	const selected = readSelectedAttribute(instance, instances);

	// Save only surviving definitions, keeping the effective copy independent of the attribute's cached declaration.
	configuration.dataLogic = local;
	if (local === undefined && selected === undefined) {
		configuration.effectiveLogic = undefined;
	} else {
		const effective: LogicDeclaration = { ...local };
		if (selected !== undefined) effective.selected = selected;
		configuration.effectiveLogic = structuredClone(effective);
	}
	return configuration.effectiveLogic;
}

/** Creates one cache entry whose own properties distinguish completed attribute reads from unread attributes. */
function getInitialConfiguration(instance: HTMLElement): InitialConfiguration {
	let configuration = initialConfigurations.get(instance);
	if (!configuration) {
		configuration = {};
		initialConfigurations.set(instance, configuration);
	}
	return configuration;
}

/**
 * Logs and removes every cyclic reference from initialized counter contributions, independent of processing order.
 * Implements `docs/design/logic-configuration.md#counter-dependency-validation`.
 *
 * @param instances - All expanded WIC instances, after each has been processed by initializeLogic().
 * @returns Nothing. Cached local and effective declarations keep only surviving contributions; attributes are not reread.
 */
export function validateCounterDependencies(instances: ReadonlySet<HTMLElement>): void {
	// Merged selected attributes create global dependencies; numeric values and query expressions do not.
	const dependencies = new Map<CounterLabel, Set<CounterLabel>>();
	const references: {
		instance: HTMLElement;
		configuration: InitialConfiguration;
		counterLabel: CounterLabel;
		referencedCounterLabel: CounterLabel;
	}[] = [];
	for (const instance of instances) {
		const configuration = initialConfigurations.get(instance);
		const selected = configuration?.selected;
		if (selected === undefined) continue;
		for (const [counterLabel, contribution] of Object.entries(selected)) {
			if (typeof contribution !== 'string') continue;
			let referencedCounters = dependencies.get(counterLabel);
			if (!referencedCounters) dependencies.set(counterLabel, referencedCounters = new Set());
			referencedCounters.add(contribution);
			references.push({
				instance,
				configuration: configuration!,
				counterLabel,
				referencedCounterLabel: contribution,
			});
		}
	}

	// Find every cycle before removing anything, so earlier removals cannot hide errors in later instances.
	const components = findCounterComponents(dependencies);
	for (const { instance, configuration, counterLabel, referencedCounterLabel } of references) {
		if (components.get(counterLabel) !== components.get(referencedCounterLabel)) continue;
		const selected = configuration.selected!;
		const origin = counterContributionOrigins.get(selected)!.get(counterLabel)!;
		const path = `${origin.path}[${JSON.stringify(counterLabel)}]`;
		const inheritedBy = origin.instance === instance ? '' : ` (inherited by ${describeElement(instance)})`;
		console.error(new Error(
			`Invalid value at ${path} on ${describeElement(origin.instance)}${inheritedBy}: ` +
			`counter contribution for ${JSON.stringify(counterLabel)} references ` +
			`${JSON.stringify(referencedCounterLabel)} in a circular dependency.`,
		), origin.instance);

		// Prune the consumer's copies without changing the shared contributions available to other consumers.
		delete selected[counterLabel];
		delete configuration.effectiveLogic!.selected![counterLabel];
	}
}

/** Groups mutually reachable counters in one graph walk; a reference is cyclic when both ends share a group. */
function findCounterComponents(
	dependencies: ReadonlyMap<CounterLabel, ReadonlySet<CounterLabel>>,
): Map<CounterLabel, CounterLabel> {
	const positions = new Map<CounterLabel, number>();
	const lowLinks = new Map<CounterLabel, number>();
	const pending: CounterLabel[] = [];
	const active = new Set<CounterLabel>();
	const components = new Map<CounterLabel, CounterLabel>();

	function visit(counterLabel: string): void {
		// Record discovery order and the earliest unfinished counter reachable from this counter.
		const position = positions.size;
		positions.set(counterLabel, position);
		lowLinks.set(counterLabel, position);
		pending.push(counterLabel);
		active.add(counterLabel);
		for (const referencedCounterLabel of dependencies.get(counterLabel) ?? []) {
			if (!positions.has(referencedCounterLabel)) {
				visit(referencedCounterLabel);
				lowLinks.set(
					counterLabel,
					Math.min(lowLinks.get(counterLabel)!, lowLinks.get(referencedCounterLabel)!),
				);
			} else if (active.has(referencedCounterLabel)) {
				lowLinks.set(
					counterLabel,
					Math.min(lowLinks.get(counterLabel)!, positions.get(referencedCounterLabel)!),
				);
			}
		}

		// A completed root closes one mutually reachable group, including isolated or missing referenced counters.
		if (lowLinks.get(counterLabel) !== position) return;
		let member: CounterLabel;
		do {
			member = pending.pop()!;
			active.delete(member);
			components.set(member, counterLabel);
		} while (member !== counterLabel);
	}

	// Disconnected declarations need independent walks; previously visited counters already have a component.
	for (const counterLabel of dependencies.keys()) {
		if (!positions.has(counterLabel)) visit(counterLabel);
	}
	return components;
}

/**
 * Reads and resolves an instance's data-common once in its own ancestor context, then caches it for descendants.
 * Implements `docs/design/logic-configuration.md#logic-attributes-and-inheritance`.
 *
 * @param instance - The expanded WIC instance supplying the shared declarations.
 * @param instances - All expanded WIC instances, including ancestors whose shared declarations have not been read yet.
 * @returns Surviving resolved declarations, or undefined for an absent or unusable attribute. Errors are logged and skipped.
 */
function readDataCommonAttribute(instance: HTMLElement, instances: ReadonlySet<HTMLElement>): LogicResult {
	// Shared declarations can be needed by descendants before this instance's own configuration is initialized.
	const configuration = getInitialConfiguration(instance);
	if (!Object.hasOwn(configuration, 'dataCommon')) {
		configuration.dataCommon = readDataLogicAttribute(instance, 'data-common', instances);
	}
	return configuration.dataCommon;
}

/**
 * Decodes and validates local or shared declarations, as described in
 * `docs/design/logic-configuration.md#logic-attributes-and-inheritance`.
 *
 * @param instance - The element declaring the attribute.
 * @param attribute - Whether to read the element's own logic or the logic it provides to descendants.
 * @param instances - Optional expanded instances for resolving inheritance and checking state targets during parsing.
 * @returns Surviving queries and, for data-common, shared contributions; undefined for an unusable attribute.
 * Invalid fields, expressions, and counter contributions are logged and skipped.
 */
export function readDataLogicAttribute(
	instance: HTMLElement,
	attribute: LogicAttribute,
	instances?: ReadonlySet<HTMLElement>,
): LogicResult {
	const logic = readJsonAttribute(instance, attribute);
	if (logic === undefined) return;
	const elementName = describeElement(instance);
	const declaration: LogicDeclaration = {};

	// Unknown fields are reported individually without preventing supported declarations from being processed.
	for (const name of Object.keys(logic)) {
		if (!LOGIC_FIELDS.includes(name) && !(attribute === 'data-common' && name === 'selected')) {
			const path = `${attribute}[${JSON.stringify(name)}]`;
			console.error(new Error(`Invalid value at ${path} on ${elementName}: unknown logic field.`), instance);
		}
	}

	// Shared contributions stay in data-common; an instance's own contributions come from its selected attribute.
	if (attribute === 'data-common' && Object.hasOwn(logic, 'selected')) {
		const selected = resolveSelected(logic.selected, instance, 'data-common.selected', instances);
		if (selected !== undefined) declaration.selected = selected;
	}

	// Resolve actions within the syntax walk so errors keep their original indices as invalid operands are removed.
	for (const name of QUERY_FIELDS) {
		if (!Object.hasOwn(logic, name)) continue;
		const resolveAction = instances
			? (action: ActionExpression, path: string) => resolveQueryAction(action, name, instance, instances, path)
			: undefined;
		const query = parseQueryValue(logic[name], elementName, `${attribute}.${name}`, resolveAction);
		if (query !== undefined) declaration[name] = query;
	}

	return declaration;
}

/**
 * Reads, merges, and caches an instance's selected attribute counter contributions.
 * Implements `docs/design/logic-configuration.md#counter-contributions`.
 *
 * @param instance - The expanded instance whose selected attribute supplies counter contributions.
 * @param instances - All expanded WIC instances, used to recognize ancestor sources.
 * @returns Surviving contributions, or undefined for an absent or unusable attribute. Empty attributes return {}.
 */
function readSelectedAttribute(
	instance: HTMLElement,
	instances: ReadonlySet<HTMLElement>,
): CounterContributions | undefined {
	// Remember absent and unusable attributes too, so configuration reuse cannot reread edited HTML or repeat errors.
	const configuration = getInitialConfiguration(instance);
	if (Object.hasOwn(configuration, 'selected')) return configuration.selected;
	const value = readJsonAttribute(instance, 'selected');
	configuration.selected = value === undefined ? undefined : resolveSelected(value, instance, 'selected', instances);
	return configuration.selected;
}

/** Parses contributions and merges an explicit ancestor's data-common.selected, with local values taking precedence. */
function resolveSelected(
	value: unknown,
	instance: HTMLElement,
	path: string,
	instances?: ReadonlySet<HTMLElement>,
): CounterContributions | undefined {
	const selected = parseSelected(value, describeElement(instance), path);
	if (selected === undefined) return;

	// Preserve syntax-only inheritance targets when no instance set is supplied to the attribute parser.
	const localOrigin = { instance, path };
	const ownOrigins = new Map<CounterLabel, CounterContributionOrigin>();
	for (const counterLabel of Object.keys(selected)) {
		if (counterLabel !== 'inherit') ownOrigins.set(counterLabel, localOrigin);
	}
	if (!instances || !Object.hasOwn(selected, 'inherit')) {
		counterContributionOrigins.set(selected, ownOrigins);
		return selected;
	}

	// Resolve the source's contributions in its own ancestor context before copying them into this declaration.
	const { inherit: target, ...ownContributions } = selected;
	const inheritancePath = `${path}["inherit"]`;
	const origin = findInheritanceSource(target as string, instance, instances, inheritancePath);
	const inherited = origin ? readDataCommonAttribute(origin, instances)?.selected : undefined;
	if (origin && inherited === undefined) {
		console.error(new Error(
			`Invalid value at ${inheritancePath} on ${describeElement(instance)}: ` +
			`source ${describeElement(origin)} has no resolved data-common.selected.`,
		), instance);
	}

	// Local values overwrite inherited copies, with original locations retained for dependency diagnostics.
	const merged = { ...inherited, ...ownContributions };
	const origins = new Map(inherited ? counterContributionOrigins.get(inherited) : undefined);
	for (const [counterLabel, contributionOrigin] of ownOrigins) {
		origins.set(counterLabel, contributionOrigin);
	}
	counterContributionOrigins.set(merged, origins);
	return merged;
}

/**
 * Resolves one checked action without reading live state values, logging and omitting unusable targets.
 *
 * @param expression - The checked action string, including any negation.
 * @param name - The containing query key, used to select the same shared field for inheritance.
 * @param instance - The declaration's owner, whose parent anchors its inheritance lookups.
 * @param instances - All expanded WIC instances, used to check inheritance and state targets.
 * @param path - The action's original location in its attribute and query.
 * @returns A copied inherited expression or the original state action, or undefined when the action is unusable.
 */
function resolveQueryAction(
	expression: ActionExpression,
	name: QueryField,
	instance: HTMLElement,
	instances: ReadonlySet<HTMLElement>,
	path: string,
): QueryExpression | undefined {
	// Syntax is already checked; resolve inherited content before preserving any requested negation.
	const separator = expression.indexOf(':');
	const negated = expression.startsWith('!');
	const action = expression.slice(negated ? 1 : 0, separator);
	const target = expression.slice(separator + 1);
	if (action === 'inherit') {
		const inherited = readInheritedValue(target, name, instance, instances, path);
		if (inherited === undefined) return;
		return negated ? ['not', inherited] : inherited;
	}

	// ID lookup avoids another instance scan; missing targets omit only this action, including when negated.
	const targetInstance = instance.ownerDocument.getElementById(target.slice(1));
	if (!targetInstance || !instances.has(targetInstance)) {
		console.error(new Error(
			`Invalid query at ${path} on ${describeElement(instance)}: ${action} target "${target}" must be a WIC instance.`,
		), instance);
		return;
	}
	return expression;
}

/** Copies a shared query after resolving its source, logging missing fields without discarding local siblings. */
function readInheritedValue(
	target: string,
	name: QueryField,
	instance: HTMLElement,
	instances: ReadonlySet<HTMLElement>,
	path: string,
): QueryExpression | undefined {
	const origin = findInheritanceSource(target, instance, instances, path);
	if (!origin) return;

	// Resolve shared queries independently of the source's selected attribute and own data-logic.
	const common = readDataCommonAttribute(origin, instances);
	const query = common?.[name];
	if (query === undefined) {
		const prefix = `Invalid value at ${path} on ${describeElement(instance)}`;
		console.error(new Error(`${prefix}: source ${describeElement(origin)} has no resolved data-common.${name}.`), instance);
		return;
	}

	// Each consumer owns a completed query copy, including any already resolved inheritance within the source.
	return structuredClone(query);
}

/** Finds the nearest matching ancestor WIC instance for query or counter-contribution inheritance. */
function findInheritanceSource(
	target: string,
	instance: HTMLElement,
	instances: ReadonlySet<HTMLElement>,
	path: string,
): HTMLElement | undefined {
	const prefix = `Invalid value at ${path} on ${describeElement(instance)}`;
	const byId = target.startsWith('#');
	const originName = byId ? target.slice(1) : target.toLowerCase();

	// Only ancestors of this declaration's owner can supply shared values.
	let origin = instance.parentElement;
	while (origin) {
		const matches = byId ? origin.id === originName : origin.localName === originName;
		if (matches && instances.has(origin)) break;
		origin = origin.parentElement;
	}
	if (!origin) {
		console.error(new Error(`${prefix}: source "${target}" must match an ancestor WIC instance.`), instance);
		return;
	}

	return origin;
}

/**
 * Decodes one JSON attribute and preserves native parse errors with their source element and attribute name.
 *
 * @param instance - The element declaring the JSON attribute.
 * @param attribute - The attribute to decode.
 * @returns The decoded object, or undefined for an absent or unusable attribute. JSON and shape errors are logged.
 */
function readJsonAttribute(instance: HTMLElement, attribute: LogicAttribute | 'selected'): JsonAttributeResult {
	// An empty selected attribute opts into clicking with no contributions; empty query attributes remain absent.
	const source = instance.getAttribute(attribute);
	if (source === null) return;
	if (source.length === 0) return attribute === 'selected' ? {} : undefined;
	const elementName = describeElement(instance);

	let value: unknown;
	try {
		value = JSON.parse(source);
	} catch (cause) {
		const originalMessage = cause instanceof Error ? cause.message : String(cause);
		console.error(new Error(`Error while parsing ${attribute} on ${elementName}: ${originalMessage}`, { cause }), instance);
		return;
	}

	// JSON primitives and arrays cannot supply the named fields required by these attributes.
	if (value === null || typeof value !== 'object' || Array.isArray(value)) {
		console.error(new Error(`Invalid ${attribute} on ${elementName}: expected an object.`), instance);
		return;
	}
	return value as Record<string, unknown>;
}

/**
 * Retains counter contributions, with inherit reserved for an ancestor target, and logs invalid entries.
 *
 * @param value - The decoded selected attribute or data-common.selected field to check.
 * @param elementName - The owning element's HTML tag and optional ID for error messages.
 * @param path - The selected attribute or data-common.selected field's original location.
 * @returns Surviving contributions and any inheritance target, or undefined for an invalid shape. Empty objects are valid.
 */
function parseSelected(value: unknown, elementName: string, path: string): CounterContributions | undefined {
	// Shared selected fields need the same object check as the standalone selected attribute.
	if (value === null || typeof value !== 'object' || Array.isArray(value)) {
		console.error(new Error(
			`Invalid value at ${path} on ${elementName}: expected an object of counter contributions.`,
		));
		return;
	}

	// The reserved entry requests a contribution merge; ordinary strings remain live counter references.
	const contributions: [CounterLabel, CounterContribution][] = [];
	for (const [counterLabel, contribution] of Object.entries(value)) {
		const contributionPath = `${path}[${JSON.stringify(counterLabel)}]`;
		if (counterLabel === 'inherit') {
			if (typeof contribution === 'string' && contribution.length > 0 && contribution !== '#') {
				contributions.push([counterLabel, contribution]);
			} else {
				console.error(new Error(
					`Invalid value at ${contributionPath} on ${elementName}: expected an ancestor #ID or WIC tag name.`,
				));
			}
			continue;
		}
		if (contribution === 'inherit') {
			console.error(new Error(
				`Invalid value at ${contributionPath} on ${elementName}: inherit is reserved and cannot be a counter label.`,
			));
			continue;
		}
		// Reject a direct self-reference before this contribution can be inherited by descendants.
		if (contribution === counterLabel) {
			console.error(new Error(
				`Invalid value at ${contributionPath} on ${elementName}: ` +
				`a counter contribution cannot reference its own counter.`,
			));
			continue;
		}
		if (typeof contribution === 'string' || (typeof contribution === 'number' && Number.isFinite(contribution))) {
			contributions.push([counterLabel, contribution]);
			continue;
		}

		console.error(new Error(
			`Invalid value at ${contributionPath} on ${elementName}: expected a finite number or counter label.`,
		));
	}
	// Construct own properties safely for ordinary counter labels such as __proto__.
	return Object.fromEntries(contributions);
}

/**
 * Formats and caches an element's tag and optional ID the first time it is described.
 *
 * @param instance - The element to identify.
 * @returns The compact HTML-style description captured on first use.
 */
function describeElement(instance: HTMLElement): string {
	// Keep diagnostics consistent even if the element's ID is edited after its first validation.
	const cached = elementDescriptions.get(instance);
	if (cached !== undefined) return cached;

	const description = instance.id ? `<${instance.localName} id="${instance.id}">` : `<${instance.localName}>`;
	elementDescriptions.set(instance, description);
	return description;
}
