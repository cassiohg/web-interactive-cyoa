import type { AnyExpression } from 'jse-eval';

/** Configuration formats whose resolved text supplies extraction and later validation. */
export type ConfigurationKind = 'expression' | 'contributions' | 'groups' | 'colors';

/** One scalar's source text and optional parsing result, retained independently of live attributes. */
export interface ExtractedExpression {
	readonly expressionText: string;
	/** Undefined before parsing, a validated tree, or null for an empty selectable or a rejected scalar. */
	expression?: AnyExpression | null;
}

/** One locally defined list entry; its containing attribute supplies the contribution/group/color format. */
export interface ExtractedListEntry {
	readonly kind: 'entry';
	/** Source spelling of the label, including any quotes and escapes; decoding and validation happen later. */
	readonly labelText: string;
	/** Null means an exclusive group omitted its optional condition; empty explicit expressions are rejected. */
	readonly expressionText: string | null;
	/** A validated tree for an explicit condition/value; bare groups have no expression to parse. */
	expression?: AnyExpression;
}

/** A structurally standalone copy call; parsing checks syntax and arguments before later target resolution. */
export interface ExtractedListCopy {
	readonly kind: 'copy';
	readonly expressionText: string;
	/** A validated call tree with string-literal arguments; target compatibility and resolution remain later checks. */
	expression?: AnyExpression;
}

/** Ordered entries and copies; parsing removes rejected items before semantic validation and copy expansion. */
export interface ExtractedList {
	readonly items: (ExtractedListEntry | ExtractedListCopy)[];
}

/** Structured source content whose records receive parsing results before later semantic validation. */
export type ExtractedConfiguration = ExtractedExpression | ExtractedList;

/** Complete saved strings shared by all present supported attributes. */
interface CapturedValues {
	/** The complete value before substitution; missing attributes have no entry in the containing map. */
	readonly originalValue: string;
	/** The prepared value used for extraction; an authored empty value remains an empty string. */
	readonly resolvedValue: string;
}

/**
 * The attribute's kind determines its extracted shape; content is optional until extraction runs.
 * Containing maps retain source elements and names without duplicating them in each record.
 */
export type CapturedAttribute = CapturedValues & (
	| { readonly kind: 'expression'; extracted?: ExtractedExpression }
	| { readonly kind: Exclude<ConfigurationKind, 'expression'>; extracted?: ExtractedList }
	| { readonly kind: undefined; extracted?: never }
);

/** Per-owner attribute storage; clipboard attribute names are designer supplied rather than a fixed key set. */
export type CapturedAttributes = Map<string, CapturedAttribute>;

/** One supported attribute's name, saved format, and permission to substitute dynamic parameters. */
export type ConfigurationAttributeDefinition = readonly [
	name: string,
	kind: ConfigurationKind | undefined,
	dynamic: boolean,
];

/** IDs come first so later attribute diagnostics observe the resolved instance identity. */
export const INSTANCE_ATTRIBUTES: readonly ConfigurationAttributeDefinition[] = [
	['id', undefined, true],
	['selectable', 'expression', true],
	['lock', 'expression', true],
	['force-select', 'expression', true],
	['freeze', 'expression', true],
	['hide', 'expression', true],
	['selected', 'contributions', true],
	['exclusive', 'groups', true],
	['colors', 'colors', true],
];

/** Fixed provided attributes include saved settings that do not permit dynamic substitution. */
export const PROVIDED_ATTRIBUTES: ReadonlyMap<string, readonly ConfigurationAttributeDefinition[]> = new Map([
	['wic-clipboard', [['id', undefined, true]]],
	['wic-counter', [['id', undefined, true], ['expression', 'expression', true], ['colors', 'colors', true]]],
	['wic-cloner', [
		['id', undefined, true], ['location', undefined, true], ['template', undefined, true],
		['limit', undefined, false], ['mode', undefined, false], ['order', undefined, false],
	]],
	['wic-cloner-remover', [['id', undefined, true], ['for', undefined, true], ['order', undefined, false]]],
	['wic-summary', [['id', undefined, true], ['selector', undefined, true]]],
	['wic-reset', [['id', undefined, true]]],
]);

/**
 * Classifies a clipboard configuration using its authored attribute name.
 * @param attributeName Full attribute name whose suffix remains designer supplied.
 * @returns The supported format, or undefined for attributes outside the four configuration prefixes.
 */
export function clipboardConfigurationKind(attributeName: string): ConfigurationKind | undefined {
	if (attributeName.startsWith('expression-')) return 'expression';
	if (attributeName.startsWith('selected-')) return 'contributions';
	if (attributeName.startsWith('exclusive-')) return 'groups';
	if (attributeName.startsWith('colors-')) return 'colors';
	return undefined;
}
