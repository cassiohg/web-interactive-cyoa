import type { AnyExpression } from 'jse-eval';
import type { TemplateArguments } from './template-arguments';
import type { ScopeContext } from './configuration-scopes';
import type { InstanceStateName } from './expression-evaluation';

/** Formats applied to receivers after copying and substitution. */
export type ConfigurationKind = 'expression' | 'contributions' | 'groups' | 'colors' | 'tallies' | 'link';

/** One scalar's source text, retained independently of live attributes. */
export interface ExtractedExpression {
	readonly expressionText: string;
}

/** One locally defined list entry; its containing attribute supplies the list format. */
export interface ExtractedListEntry {
	readonly kind: 'entry';
	/** Source spelling of the label, including quotes and escapes, preserved after parsing for diagnostics. */
	readonly labelText: string;
	/** The decoded label when validated in place. */
	label?: string;
	/** Null means a bare group or tally, or a link label. Empty explicit expressions are rejected. */
	readonly expressionText: string | null;
}

/** Entries in receiver order, before label validation and precedence. */
export interface ExtractedList {
	readonly items: ExtractedListEntry[];
}

/** Complete saved strings shared by all present supported attributes. */
interface CapturedValues {
	/** Saved value before resolving copies or substituting parameters for the receiver. */
	readonly originalValue: string;
	/** Final receiver text, saved source text, or the substituted nonconfiguration value. */
	resolvedValue: string;
	/** Declarations that apply to this attribute in expansion order, needed only until receiver validation. */
	templateArguments?: readonly TemplateArguments[];
	/** Final receiver text and validated trees for the scalar or winning list entries. */
	resolved?: ResolvedConfiguration | null;
	/** An attribute rejected during capture, receiver validation or reference resolution. */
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
 * Receiver validation uses extracted content temporarily. Validated receiver trees belong to resolved records.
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
	frozen: [1], hidden: [1], round: [1, 2], floor: [1, 2], ceil: [1, 2],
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
		['id', undefined, true], ['for', undefined, true], ['expression', 'expression', true, { required: true }],
		['colors', 'colors', true], ['animate', undefined, false, { bare: true }],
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
		['id', undefined, true], ['counter', undefined, true], ['tallies', 'tallies', true], ['link', 'link', true],
		['min', undefined, true, { required: true }], ['max', undefined, true, { required: true }],
		['animate', undefined, false, { bare: true }],
		['float', undefined, false, { bare: true }], ['unique', undefined, false, { bare: true }],
		['different', undefined, false, { bare: true }], ['limit', 'expression', true], ['reroll-limit', 'expression', true],
		['lock', 'expression', true], ['freeze', 'expression', true], ['contributions', 'contributions', true],
	],
	'wic-reroll': [
		['id', undefined, true], ['for', undefined, true, { required: true }],
		['result', 'expression', true], ['lock', 'expression', true], ['contributions', 'contributions', true],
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
