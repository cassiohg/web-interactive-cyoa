import type { AnyExpression } from 'jse-eval';
import type { ConfigurationDefinition } from './configuration-reading';
import type { ScopeContext } from './configuration-scopes';
import type { InstanceStateName } from './expression-evaluation';

/** Supported reusable-definition and resolved-receiver formats. */
export type ConfigurationKind = 'expression' | 'contributions' | 'groups' | 'colors';

/** One scalar's source text, retained independently of live attributes. */
export interface ExtractedExpression {
	readonly expressionText: string;
}

/** One locally defined list entry; its containing attribute supplies the contribution/group/color format. */
export interface ExtractedListEntry {
	readonly kind: 'entry';
	/** Source spelling of the label, including quotes and escapes, preserved after parsing for diagnostics. */
	readonly labelText: string;
	/** The decoded label when validated in place. */
	label?: string;
	/** Null means an exclusive group omitted its optional condition; empty explicit expressions are rejected. */
	readonly expressionText: string | null;
}

/** A structurally standalone copy call whose literal address is checked during definition preparation. */
export interface ExtractedListCopy {
	readonly kind: 'copy';
	readonly expressionText: string;
}

/** Entries and copies in authored order, before label validation and precedence. */
export interface ExtractedList {
	readonly items: (ExtractedListEntry | ExtractedListCopy)[];
}

/** Structured source content used to read reusable definitions. */
export type ExtractedConfiguration = ExtractedExpression | ExtractedList;

/** Complete saved strings shared by all present supported attributes. */
interface CapturedValues {
	/** The complete value before dynamic substitution, after any template arguments on an instance. */
	readonly originalValue: string;
	/** Final receiver text, saved source text, or the substituted nonconfiguration value. */
	resolvedValue: string;
	/** Only a saved template can require argument substitution before WIC reads the definition on an instance. */
	readonly deferred?: true;
	/** Reusable source; null records a rejected definition independently of its receiver result. */
	definition?: ConfigurationDefinition | null;
	/** Final receiver text and validated trees for the scalar or winning list entries. */
	resolved?: ResolvedConfiguration | null;
	/** An authored attribute value rejected during capture or reference resolution. */
	rejected?: true;
}

/** One winning list value after copying, receiver substitution and label validation. */
export interface ResolvedListEntry {
	readonly kind: 'entry';
	readonly label: string;
	readonly labelText: string;
	readonly expressionText: string | null;
	readonly expression: AnyExpression | null;
}

/** Receiver configuration after resolving copies, binding scopes and validating expressions. */
export type ResolvedConfiguration =
	| { readonly kind: 'expression'; readonly expressionText: string; readonly expression: AnyExpression }
	| { readonly kind: Exclude<ConfigurationKind, 'expression'>; readonly items: readonly ResolvedListEntry[] };

/**
 * Definition preparation uses extracted content temporarily. Validated receiver trees belong to resolved records.
 * Containing maps retain source elements and names without duplicating them in each record.
 */
export type CapturedAttribute = CapturedValues & (
	| { readonly kind: 'expression'; extracted?: ExtractedExpression }
	| { readonly kind: Exclude<ConfigurationKind, 'expression'>; extracted?: ExtractedList }
	| { readonly kind: undefined; extracted?: never }
);

/** Captured attributes for one element, including designer-supplied clipboard attribute names. */
export type CapturedAttributes = Map<string, CapturedAttribute>;

/** Saved element configuration shared by preparation and copy resolution. */
export interface WicElementConfiguration {
	readonly element: Element;
	readonly id: string | null;
	readonly attributes: CapturedAttributes;
	readonly scope: ScopeContext;
	/** Whether the element may supply a standalone list copy. */
	readonly copyable: boolean;
	readonly receiver: boolean;
	state?: Readonly<Partial<Record<InstanceStateName, boolean>>>;
}

/** One supported attribute's name, saved format, dynamic substitution permission, and optional rules. */
export type ConfigurationAttributeDefinition = readonly [
	name: string,
	kind: ConfigurationKind | undefined,
	dynamic: boolean,
	rules?: { readonly required?: true; readonly bare?: true },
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
	['contributions', 'contributions', true],
	['exclusive', 'groups', true],
	['colors', 'colors', true],
];

/** Fixed provided attributes include saved settings that do not permit dynamic substitution. */
// TypeScript treats the prototype setter as a data property; check the values, then expose only lookup entries.
export const PROVIDED_ATTRIBUTES = {
	__proto__: null,
	'wic-clipboard': [['id', undefined, true]],
	'wic-show': [
		['id', undefined, true], ['expression', 'expression', true, { required: true }], ['colors', 'colors', true],
	],
	'wic-cloner': [
		['id', undefined, true], ['location', undefined, true, { required: true }],
		['template', undefined, true, { required: true }],
		['limit', 'expression', true], ['lock', 'expression', true], ['freeze', 'expression', true],
		['mode', undefined, false], ['order', undefined, false],
	],
	'wic-cloner-remover': [
		['id', undefined, true], ['for', undefined, true, { required: true }], ['order', undefined, false],
		['count', 'expression', true], ['lock', 'expression', true],
	],
	'wic-increment': [
		['id', undefined, true], ['contributions', 'contributions', true], ['colors', 'colors', true],
		['lock', 'expression', true], ['freeze', 'expression', true], ['min', 'expression', true],
		['max', 'expression', true],
	],
	'wic-decrement': [['id', undefined, true], ['for', undefined, true], ['lock', 'expression', true]],
	'wic-roll': [
		['id', undefined, true], ['counter', undefined, true, { required: true }],
		['min', undefined, true, { required: true }], ['max', undefined, true, { required: true }],
		['float', undefined, false, { bare: true }], ['limit', 'expression', true], ['freeze', 'expression', true],
	],
	'wic-summary': [['id', undefined, true], ['selector', undefined, true, { required: true }]],
	'wic-picker': [
		['id', undefined, true], ['selector', undefined, true], ['template', undefined, true],
		['menu-empty', undefined, true], ['repeatable', undefined, false, { bare: true }],
		['independent', undefined, false, { bare: true }], ['freeze', 'expression', true],
	],
	'wic-reset': [['id', undefined, true], ['selector', undefined, true]],
} satisfies Record<string, readonly ConfigurationAttributeDefinition[] | null> as unknown as
	Readonly<Record<string, readonly ConfigurationAttributeDefinition[] | undefined>>;

/**
 * Classifies a clipboard configuration using its authored attribute name.
 * @param attributeName Full attribute name whose suffix remains designer supplied.
 * @returns The supported format, or undefined for attributes outside the four configuration prefixes.
 */
export function clipboardConfigurationKind(attributeName: string): ConfigurationKind | undefined {
	if (attributeName.startsWith('expression-')) return 'expression';
	if (attributeName.startsWith('contributions-')) return 'contributions';
	if (attributeName.startsWith('exclusive-')) return 'groups';
	if (attributeName.startsWith('colors-')) return 'colors';
	return undefined;
}
