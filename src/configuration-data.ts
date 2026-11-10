import type { AnyExpression } from 'jse-eval';
import type { ConfigurationDefinition } from './configuration-definitions';

/** Supported reusable-definition and resolved-receiver formats. */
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
	/** Source spelling of the label, including quotes and escapes, preserved after parsing for diagnostics. */
	readonly labelText: string;
	/** Undefined before parsing; the decoded, validated label remains independent of its source spelling. */
	label?: string;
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

/** Ordered entries and copies; parsing removes rejected labels and expressions before copy expansion and precedence. */
export interface ExtractedList {
	readonly items: (ExtractedListEntry | ExtractedListCopy)[];
}

/** Structured source content whose records receive accepted labels and expression trees before target validation. */
export type ExtractedConfiguration = ExtractedExpression | ExtractedList;

/** Complete saved strings shared by all present supported attributes. */
interface CapturedValues {
	/** The complete value before substitution; missing attributes have no entry in the containing map. */
	readonly originalValue: string;
	/** Accepted final text on receivers, reusable text on inert sources, or the substituted nonconfiguration value. */
	resolvedValue: string;
	/** Syntax-checked reusable source; null records a rejected scalar independently of its receiver result. */
	definition?: ConfigurationDefinition | null;
	/** Final receiver text and winning entries; runtime expression parsing is a subsequent stage. */
	resolved?: ResolvedConfiguration | null;
}

/** One winning list value after copying, receiver substitution and label validation. */
export interface ResolvedListEntry {
	readonly kind: 'entry';
	readonly label: string;
	readonly labelText: string;
	readonly expressionText: string | null;
}

/** Copy resolution's public output, without runtime expression trees or reactive dependencies. */
export type ResolvedConfiguration =
	| { readonly kind: 'expression'; readonly expressionText: string }
	| { readonly kind: Exclude<ConfigurationKind, 'expression'>; readonly items: readonly ResolvedListEntry[] };

/**
 * Production adds independent definition and resolved records after capture. The extracted field belongs to
 * structural extraction and the standalone parsing helper; production source checking uses it only temporarily.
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

/** Shared WIC function names and arities for expression calls and counter-label reservations. */
// TypeScript treats the prototype setter as a data property; check the values, then expose only lookup entries.
export const FUNCTION_ARITIES = {
	__proto__: null,
	selected: [1], selectable: [1], locked: [1], forceSelected: [1],
	frozen: [1], hidden: [1], copy: [2], round: [1, 2], floor: [1, 2], ceil: [1, 2],
} satisfies Record<string, readonly number[] | null> as unknown as Readonly<Record<string, readonly number[] | undefined>>;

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
// TypeScript treats the prototype setter as a data property; check the values, then expose only lookup entries.
export const PROVIDED_ATTRIBUTES = {
	__proto__: null,
	'wic-clipboard': [['id', undefined, true]],
	'wic-counter': [['id', undefined, true], ['expression', 'expression', true], ['colors', 'colors', true]],
	'wic-cloner': [
		['id', undefined, true], ['location', undefined, true], ['template', undefined, true],
		['limit', undefined, false], ['mode', undefined, false], ['order', undefined, false],
	],
	'wic-cloner-remover': [['id', undefined, true], ['for', undefined, true], ['order', undefined, false]],
	'wic-summary': [['id', undefined, true], ['selector', undefined, true]],
	'wic-reset': [['id', undefined, true]],
} satisfies Record<string, readonly ConfigurationAttributeDefinition[] | null> as unknown as
	Readonly<Record<string, readonly ConfigurationAttributeDefinition[] | undefined>>;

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
