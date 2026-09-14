import { parseQueryValue } from './queries';

/** A decoded logic declaration, an unusable declaration, or an absent attribute. */
export type LogicResult = Record<string, unknown> | Error | undefined;

/** Attributes containing label declarations and query expressions. */
type LogicAttribute = 'data-logic' | 'data-common';

const QUERY_FIELDS: readonly string[] = ['selectable', 'hideable', 'lockable', 'forceSelectable'];
const LOGIC_FIELDS: readonly string[] = ['selected', ...QUERY_FIELDS];

/**
 * Checks an instance's own logic and explicit inheritance references without applying shared logic to its source.
 * Implements `docs/design.md#logic-attributes-and-inheritance`, `docs/design.md#label-declarations`,
 * and `docs/design.md#query-expressions`.
 *
 * @param instance - The expanded element whose attributes already include template defaults.
 * @param commonLogic - Every expanded instance mapped to its already checked data-common declaration.
 * @returns The instance's own decoded logic, undefined when absent or empty, or an Error describing unusable declarations.
 */
export function initializeLogic(instance: HTMLElement, commonLogic: ReadonlyMap<HTMLElement, LogicResult>): LogicResult {
	// Shared declarations remain separate from the logic belonging to this element.
	const logic = readLogicAttribute(instance, 'data-logic');
	if (logic instanceof Error) return logic;

	// Inheritance still needs validation when this instance has no local data-logic attribute.
	const error = validateInheritance(instance, commonLogic);
	if (error) return error;
	return logic;
}

/**
 * Decodes and validates local or shared declarations, as described in `docs/design.md#logic-attributes-and-inheritance`.
 *
 * @param instance - The element declaring the attribute.
 * @param attribute - Whether to read the element's own logic or the logic it provides to descendants.
 * @returns Checked declarations, undefined when the attribute is absent or empty, or a contextual Error.
 */
export function readLogicAttribute(instance: HTMLElement, attribute: LogicAttribute): LogicResult {
	const logic = readJsonAttribute(instance, attribute);
	if (logic === undefined || logic instanceof Error) return logic;
	const elementName = describeElement(instance);

	// Both declaration attributes use the same field names; inheritance is expressed only through data-inherit.
	for (const [name, value] of Object.entries(logic)) {
		const path = `${attribute}[${JSON.stringify(name)}]`;
		if (!LOGIC_FIELDS.includes(name)) {
			return new Error(`Invalid value at ${path} on ${elementName}: unknown logic field.`);
		}
		if (value === 'inherit') {
			return new Error(`Invalid value at ${path} on ${elementName}: use data-inherit to name an ancestor source.`);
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

	return logic;
}

/**
 * Checks inheritance references to ancestor WIC instances by prefixed ID or nearest matching tag name.
 *
 * @param instance - The child declaring data-inherit.
 * @param commonLogic - Every expanded instance and its checked data-common declaration, including absent or invalid ones.
 * @returns A contextual Error for an invalid reference, or undefined when all references are valid or absent.
 */
function validateInheritance(instance: HTMLElement, commonLogic: ReadonlyMap<HTMLElement, LogicResult>): Error | undefined {
	const inheritance = readJsonAttribute(instance, 'data-inherit');
	if (inheritance === undefined || inheritance instanceof Error) return inheritance;
	const elementName = describeElement(instance);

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
			if (matches && commonLogic.has(origin)) break;
			origin = origin.parentElement;
		}
		if (!origin) {
			return new Error(
				`Invalid value at ${path} on ${elementName}: source "${originReference}" must match an ancestor WIC instance.`,
			);
		}

		// Read this source's data-common; missing fields do not fall back to data-logic or a more distant ancestor.
		const common = commonLogic.get(origin);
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
	}
}

/**
 * Decodes one JSON attribute and preserves native parse errors with their source element and attribute name.
 *
 * @param instance - The element declaring the JSON attribute.
 * @param attribute - The attribute to decode.
 * @returns The decoded object, undefined for absent or empty attributes, or a contextual Error.
 */
function readJsonAttribute(instance: HTMLElement, attribute: LogicAttribute | 'data-inherit'): LogicResult {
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
 * Formats an element's tag and optional ID for validation errors.
 *
 * @param instance - The element to identify.
 * @returns A compact HTML-style description of the element.
 */
function describeElement(instance: HTMLElement): string {
	return instance.id ? `<${instance.localName} id="${instance.id}">` : `<${instance.localName}>`;
}
