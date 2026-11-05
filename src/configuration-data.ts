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

/** A structurally standalone copy call; syntax, arguments, target compatibility and resolution are checked later. */
export interface ExtractedListCopy {
	readonly kind: 'copy';
	readonly expressionText: string;
	/** A validated call tree; literal-only arguments and target compatibility remain later checks. */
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
