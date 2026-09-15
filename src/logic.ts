import { parseQueryValue, type ActionExpression, type QueryExpression } from './queries';

/** Validated label declarations, optional label inheritance, and query expressions belonging to one logic attribute. */
export type LogicDeclaration = {
	selected?: Record<string, number | string>;
	selectable?: QueryExpression;
	hideable?: QueryExpression;
	lockable?: QueryExpression;
	forceSelectable?: QueryExpression;
};

/** Surviving declarations, or undefined when an attribute is absent or cannot be decoded. */
export type LogicResult = LogicDeclaration | undefined;

/** Attributes containing label declarations and query expressions. */
type LogicAttribute = 'data-logic' | 'data-common';

/** A decoded JSON object whose field values have not yet been validated. */
type JsonAttributeResult = Record<string, unknown> | undefined;

/** Shared declarations may be saved before their owner's own data-logic is initialized. */
type InitialConfiguration = {
	dataCommon: LogicResult;
	dataLogic?: LogicResult;
	effectiveLogic?: LogicResult;
};

const QUERY_FIELDS = ['selectable', 'hideable', 'lockable', 'forceSelectable'] as const;
const LOGIC_FIELDS: readonly string[] = ['selected', ...QUERY_FIELDS];
type QueryField = typeof QUERY_FIELDS[number];

// These page-lifetime definitions are retained independently of mutable instance state.
const initialConfigurations = new Map<HTMLElement, InitialConfiguration>();

// Cache each element's first diagnostic description independently of its parsed logic.
const elementDescriptions = new WeakMap<HTMLElement, string>();

/**
 * Saves validated attributes and effective logic once, then reuses that configuration without reading the DOM again.
 * Implements `docs/design/logic-configuration.md#logic-attributes-and-inheritance`,
 * `docs/design/logic-configuration.md#label-declarations`,
 * and `docs/design/logic-configuration.md#query-expressions`.
 *
 * @param instance - The expanded element whose attributes already include template defaults.
 * @param instances - All expanded WIC instances, used to recognize sources independently of cached declarations.
 * @returns Saved surviving logic, or undefined when data-logic is absent or cannot be decoded.
 * Errors are logged and skipped.
 */
export function initializeLogic(
	instance: HTMLElement,
	instances: ReadonlySet<HTMLElement>,
): LogicResult {
	// A saved undefined is complete too; invalid or absent attributes must not trigger another read.
	const cached = initialConfigurations.get(instance);
	if (cached && Object.hasOwn(cached, 'effectiveLogic')) return cached.effectiveLogic;

	// Process each attribute independently so unusable shared declarations cannot discard valid local logic.
	readDataCommonAttribute(instance, instances);
	const local = readDataLogicAttribute(instance, 'data-logic', instances);

	// Save only surviving definitions, keeping the effective copy independent of the attribute's cached declaration.
	const configuration = initialConfigurations.get(instance)!;
	configuration.dataLogic = local;
	configuration.effectiveLogic = local === undefined ? undefined : structuredClone(local);
	return configuration.effectiveLogic;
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
	// Source resolution always advances to strict ancestors, so it can complete before this source's cache entry is created.
	let cached = initialConfigurations.get(instance);
	if (!cached) {
		cached = { dataCommon: readDataLogicAttribute(instance, 'data-common', instances) };
		initialConfigurations.set(instance, cached);
	}
	return cached.dataCommon;
}

/**
 * Decodes and validates local or shared declarations, as described in
 * `docs/design/logic-configuration.md#logic-attributes-and-inheritance`.
 *
 * @param instance - The element declaring the attribute.
 * @param attribute - Whether to read the element's own logic or the logic it provides to descendants.
 * @param instances - Optional expanded instances for resolving inheritance and checking state targets during parsing.
 * @returns Surviving declarations, or undefined for an absent or unusable attribute. Invalid fields and labels are logged.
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
		if (!LOGIC_FIELDS.includes(name)) {
			const path = `${attribute}[${JSON.stringify(name)}]`;
			console.error(new Error(`Invalid value at ${path} on ${elementName}: unknown logic field.`), instance);
		}
	}

	// Retain valid labels, then consume explicit inheritance with surviving local values taking precedence.
	if (Object.hasOwn(logic, 'selected')) {
		const selected = parseSelected(logic.selected, elementName, `${attribute}.selected`);
		if (selected !== undefined) {
			if (instances && Object.hasOwn(selected, 'inherit')) {
				const { inherit: target, ...ownLabels } = selected;
				const inherited = readInheritedValue(
					target as string, 'selected', instance, instances, `${attribute}.selected["inherit"]`,
				);
				declaration.selected = { ...inherited, ...ownLabels };
			} else {
				declaration.selected = selected;
			}
		}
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

/** Copies a surviving shared field after resolving its source, logging missing fields without discarding local siblings. */
function readInheritedValue<Key extends keyof LogicDeclaration>(
	target: string,
	name: Key,
	instance: HTMLElement,
	instances: ReadonlySet<HTMLElement>,
	path: string,
): NonNullable<LogicDeclaration[Key]> | undefined {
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

	// Source errors are logged at their original paths; only its surviving declarations are available to inherit.
	const common = readDataCommonAttribute(origin, instances);
	if (common === undefined || !Object.hasOwn(common, name)) {
		console.error(new Error(`${prefix}: source ${describeElement(origin)} has no resolved data-common.${name}.`), instance);
		return;
	}

	// Consumers own copies of completed source values, never unresolved inheritance or shared mutable objects.
	return structuredClone(common[name]) as NonNullable<LogicDeclaration[Key]>;
}

/**
 * Decodes one JSON attribute and preserves native parse errors with their source element and attribute name.
 *
 * @param instance - The element declaring the JSON attribute.
 * @param attribute - The attribute to decode.
 * @returns The decoded object, or undefined for an absent or unusable attribute. JSON and shape errors are logged.
 */
function readJsonAttribute(instance: HTMLElement, attribute: LogicAttribute): JsonAttributeResult {
	// Empty attributes intentionally behave like absent attributes for both declaration formats.
	const source = instance.getAttribute(attribute);
	if (source === null || source.length === 0) return;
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
 * Retains numeric and label-reference values, with inherit reserved for an ancestor target, and logs invalid entries.
 *
 * @param value - The decoded selected field to check.
 * @param elementName - The owning element's HTML tag and optional ID for error messages.
 * @param path - The selected field's location in data-logic or data-common.
 * @returns Surviving label declarations, or undefined for an invalid selected shape. Empty label declarations are valid.
 */
function parseSelected(value: unknown, elementName: string, path: string): Record<string, number | string> | undefined {
	// A label declaration must be an object rather than null, an array, or a primitive value.
	if (value === null || typeof value !== 'object' || Array.isArray(value)) {
		console.error(new Error(`Invalid value at ${path} on ${elementName}: expected an object of label values.`));
		return;
	}

	// The reserved entry requests a label merge; ordinary strings remain live label references.
	const labels: [string, number | string][] = [];
	for (const [label, labelValue] of Object.entries(value)) {
		const labelPath = `${path}[${JSON.stringify(label)}]`;
		if (label === 'inherit') {
			if (typeof labelValue === 'string' && labelValue.length > 0 && labelValue !== '#') {
				labels.push([label, labelValue]);
			} else {
				console.error(new Error(`Invalid value at ${labelPath} on ${elementName}: expected an ancestor #ID or WIC tag name.`));
			}
			continue;
		}
		if (labelValue === 'inherit') {
			console.error(new Error(`Invalid value at ${labelPath} on ${elementName}: inherit is reserved and cannot name a label.`));
			continue;
		}
		if (typeof labelValue === 'string' || (typeof labelValue === 'number' && Number.isFinite(labelValue))) {
			labels.push([label, labelValue]);
			continue;
		}

		console.error(new Error(`Invalid value at ${labelPath} on ${elementName}: expected a finite number or label name.`));
	}
	// Construct own properties safely for ordinary label names such as __proto__.
	return Object.fromEntries(labels);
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
