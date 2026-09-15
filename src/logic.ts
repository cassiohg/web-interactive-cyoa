import { parseQueryValue, type QueryExpression } from './queries';

/** Validated label declarations and query expressions belonging to one logic attribute. */
export type LogicDeclaration = {
	selected?: Record<string, number | string>;
	selectable?: QueryExpression;
	hideable?: QueryExpression;
	lockable?: QueryExpression;
	forceSelectable?: QueryExpression;
};

/** A decoded logic declaration, an unusable declaration, or an absent attribute. */
export type LogicResult = LogicDeclaration | Error | undefined;

/** Attributes containing label declarations and query expressions. */
type LogicAttribute = 'data-logic' | 'data-common';

/** A decoded JSON object whose field values have not yet been validated. */
type JsonAttributeResult = Record<string, unknown> | Error | undefined;

/** Saved results; only dataCommon is present when a descendant reads its source before that source initializes. */
type InitialConfiguration = {
	dataCommon: LogicResult;
	dataLogic?: LogicResult;
	dataInherit?: LogicResult;
	effectiveLogic?: LogicResult;
};

const QUERY_FIELDS = ['selectable', 'hideable', 'lockable', 'forceSelectable'] as const;
const LOGIC_FIELDS: readonly string[] = ['selected', ...QUERY_FIELDS];

// These page-lifetime definitions are retained independently of mutable instance state.
const initialConfigurations = new Map<HTMLElement, InitialConfiguration>();

// Cache each element's first diagnostic description independently of its parsed logic.
const elementDescriptions = new WeakMap<HTMLElement, string>();

/**
 * Saves validated attributes and effective logic once, then reuses that configuration without reading the DOM again.
 * Implements `docs/design.md#logic-attributes-and-inheritance`, `docs/design.md#label-declarations`,
 * and `docs/design.md#query-expressions`.
 *
 * @param instance - The expanded element whose attributes already include template defaults.
 * @param instances - All expanded WIC instances, used to recognize sources independently of cached declarations.
 * @returns Saved effective logic, undefined when local and inherited logic are absent, or the first validation Error.
 */
export function initializeLogic(
	instance: HTMLElement,
	instances: ReadonlySet<HTMLElement>,
): LogicResult {
	// An explicitly saved undefined or Error is complete too; neither should trigger another attribute read.
	const cached = initialConfigurations.get(instance);
	if (cached && Object.hasOwn(cached, 'effectiveLogic')) return cached.effectiveLogic;

	// Capture every attribute result before reporting an error, so later calls never retry against edited HTML.
	const common = readDataCommonAttribute(instance);
	const local = readDataLogicAttribute(instance, 'data-logic');
	const inherited = resolveInheritance(instance, instances);

	// Shared declarations supply descendants; only local and explicitly inherited values form this instance's logic.
	let effective: LogicResult;
	if (common instanceof Error) effective = common;
	else if (local instanceof Error) effective = local;
	else if (inherited instanceof Error) effective = inherited;
	else effective = mergeLogic(local, inherited);

	initialConfigurations.set(instance, {
		dataCommon: common,
		dataLogic: local,
		dataInherit: inherited,
		effectiveLogic: effective,
	});
	return effective;
}

/**
 * Reads and validates an instance's data-common once, caching the result for later validation and inheritance lookups.
 * Implements `docs/design.md#logic-attributes-and-inheritance`.
 *
 * @param instance - The expanded WIC instance supplying the shared declarations.
 * @returns Checked declarations, undefined for an absent or empty attribute, or a contextual Error.
 */
function readDataCommonAttribute(instance: HTMLElement): LogicResult {
	// Reading a source early records its common declaration without initializing its own logic or inheritance.
	let cached = initialConfigurations.get(instance);
	if (!cached) {
		cached = { dataCommon: readDataLogicAttribute(instance, 'data-common') };
		initialConfigurations.set(instance, cached);
	}
	return cached.dataCommon;
}

/**
 * Decodes and validates local or shared declarations, as described in `docs/design.md#logic-attributes-and-inheritance`.
 *
 * @param instance - The element declaring the attribute.
 * @param attribute - Whether to read the element's own logic or the logic it provides to descendants.
 * @returns Checked declarations, undefined when the attribute is absent or empty, or a contextual Error.
 */
export function readDataLogicAttribute(instance: HTMLElement, attribute: LogicAttribute): LogicResult {
	const logic = readJsonAttribute(instance, attribute);
	if (logic === undefined || logic instanceof Error) return logic;
	const elementName = describeElement(instance);

	// Both declaration attributes accept the same logic fields.
	for (const name of Object.keys(logic)) {
		if (!LOGIC_FIELDS.includes(name)) {
			const path = `${attribute}[${JSON.stringify(name)}]`;
			return new Error(`Invalid value at ${path} on ${elementName}: unknown logic field.`);
		}
	}

	// Shared label declarations are checked without contributing values to the source element.
	if (Object.hasOwn(logic, 'selected')) {
		const error = validateSelected(logic.selected, elementName, `${attribute}.selected`);
		if (error) return error;
	}

	// Reuse the recursive query checks with the correct attribute and expression path.
	for (const name of QUERY_FIELDS) {
		if (!Object.hasOwn(logic, name)) continue;
		const query = parseQueryValue(logic[name], elementName, `${attribute}.${name}`);
		if (query instanceof Error) return query;
		logic[name] = query;
	}

	return logic as LogicDeclaration;
}

/**
 * Resolves inheritance references by prefixed ID or nearest matching WIC tag and copies the requested declarations.
 *
 * @param instance - The child declaring data-inherit.
 * @param instances - All expanded WIC instances, including sources whose data-common has not been read yet.
 * @returns Copied inherited declarations, undefined for an absent or empty attribute, or a contextual Error.
 */
function resolveInheritance(
	instance: HTMLElement,
	instances: ReadonlySet<HTMLElement>,
): LogicResult {
	const inheritance = readJsonAttribute(instance, 'data-inherit');
	if (inheritance === undefined || inheritance instanceof Error) return inheritance;
	const elementName = describeElement(instance);
	const inherited: Record<string, unknown> = {};

	// Each reference names a source by #ID or tag name, and every key names a supported logic field.
	for (const [name, originReference] of Object.entries(inheritance)) {
		const path = `data-inherit[${JSON.stringify(name)}]`;
		if (!LOGIC_FIELDS.includes(name)) {
			return new Error(`Invalid value at ${path} on ${elementName}: unknown logic field.`);
		}
		if (typeof originReference !== 'string' || originReference.length === 0 || originReference === '#') {
			return new Error(`Invalid value at ${path} on ${elementName}: expected an ancestor #ID or WIC tag name.`);
		}
		const byId = originReference.startsWith('#');
		const originName = byId ? originReference.slice(1) : originReference.toLowerCase();

		// Walk outward from the parent and stop at the closest matching WIC instance, without a document scan.
		let origin = instance.parentElement;
		while (origin) {
			const matches = byId ? origin.id === originName : origin.localName === originName;
			if (matches && instances.has(origin)) break;
			origin = origin.parentElement;
		}
		if (!origin) {
			return new Error(
				`Invalid value at ${path} on ${elementName}: source "${originReference}" must match an ancestor WIC instance.`,
			);
		}

		// Read this source's data-common; missing fields do not fall back to data-logic or a more distant ancestor.
		const common = readDataCommonAttribute(origin);
		if (common instanceof Error) {
			return new Error(
				`Invalid value at ${path} on ${elementName}: source "${originReference}" has invalid data-common.`,
				{ cause: common },
			);
		}
		if (common === undefined || !Object.hasOwn(common, name)) {
			return new Error(
				`Invalid value at ${path} on ${elementName}: source "${originReference}" does not declare data-common.${name}.`,
			);
		}

		// Own the copied arrays and objects so a child's declarations do not share mutable values with its source.
		inherited[name] = structuredClone(common[name as keyof LogicDeclaration]);
	}
	return inherited as LogicDeclaration;
}

/**
 * Combines validated local and inherited declarations into a separate effective configuration.
 *
 * @param local - The instance's own data-logic declarations, or undefined when absent.
 * @param inherited - Copied declarations resolved from data-inherit, or undefined when absent.
 * @returns Effective logic with local label precedence and AND-combined queries, or undefined when both inputs are absent.
 */
function mergeLogic(
	local: LogicDeclaration | undefined,
	inherited: LogicDeclaration | undefined,
): LogicDeclaration | undefined {
	if (local === undefined && inherited === undefined) return;
	const merged: LogicDeclaration = { ...inherited, ...local };

	// Copy inherited labels first, then overwrite matching names with local numbers or label references.
	if (inherited?.selected && local?.selected) {
		merged.selected = { ...inherited.selected, ...local.selected };
	}

	// Preserve expressions and label references for runtime evaluation; only compose their saved definitions here.
	for (const name of QUERY_FIELDS) {
		const inheritedQuery = inherited?.[name];
		const localQuery = local?.[name];
		if (inheritedQuery !== undefined && localQuery !== undefined) {
			merged[name] = ['and', inheritedQuery, localQuery];
		}
	}

	// The saved effective definition owns its nested values independently of the saved attribute declarations.
	return structuredClone(merged);
}

/**
 * Decodes one JSON attribute and preserves native parse errors with their source element and attribute name.
 *
 * @param instance - The element declaring the JSON attribute.
 * @param attribute - The attribute to decode.
 * @returns The decoded object, undefined for absent or empty attributes, or a contextual Error.
 */
function readJsonAttribute(instance: HTMLElement, attribute: LogicAttribute | 'data-inherit'): JsonAttributeResult {
	// Empty attributes intentionally behave like absent attributes for all three declaration formats.
	const source = instance.getAttribute(attribute);
	if (source === null || source.length === 0) return;
	const elementName = describeElement(instance);

	let value: unknown;
	try {
		value = JSON.parse(source);
	} catch (cause) {
		const originalMessage = cause instanceof Error ? cause.message : String(cause);
		return new Error(`Error while parsing ${attribute} on ${elementName}: ${originalMessage}`, { cause });
	}

	// JSON primitives and arrays cannot supply the named fields required by these attributes.
	if (value === null || typeof value !== 'object' || Array.isArray(value)) {
		return new Error(`Invalid ${attribute} on ${elementName}: expected an object.`);
	}
	return value as Record<string, unknown>;
}

/**
 * Checks that selected declares labels with numeric values or references to other labels.
 *
 * @param value - The decoded selected field to check.
 * @param elementName - The owning element's HTML tag and optional ID for error messages.
 * @param path - The selected field's location in data-logic or data-common.
 * @returns An Error identifying the invalid declaration and its path, or undefined when all values are valid.
 */
function validateSelected(value: unknown, elementName: string, path: string): Error | undefined {
	// A label declaration must be an object rather than null, an array, or a primitive value.
	if (value === null || typeof value !== 'object' || Array.isArray(value)) {
		return new Error(`Invalid value at ${path} on ${elementName}: expected an object of label values.`);
	}

	// Check syntax only; referenced labels are resolved during evaluation and need not exist at initialization.
	for (const [label, labelValue] of Object.entries(value)) {
		if (typeof labelValue === 'string') continue;
		if (typeof labelValue === 'number' && Number.isFinite(labelValue)) continue;

		const labelPath = `${path}[${JSON.stringify(label)}]`;
		return new Error(`Invalid value at ${labelPath} on ${elementName}: expected a finite number or label name.`);
	}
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
