/** Configuration formats whose resolved text supplies extraction and later validation. */
export type ConfigurationKind = 'expression' | 'contributions' | 'groups' | 'colors';

/** One scalar expression's source text, retained without parsing or evaluation. */
export interface ExtractedExpression {
	readonly expressionText: string;
}

/** One locally defined list entry; its containing attribute supplies the contribution/group/color format. */
export interface ExtractedListEntry {
	readonly kind: 'entry';
	/** Source spelling of the label, including any quotes and escapes; decoding and validation happen later. */
	readonly labelText: string;
	/** Null means an exclusive group omitted its optional condition; empty explicit expressions are rejected. */
	readonly expressionText: string | null;
}

/** A structurally standalone copy call; syntax, arguments, target compatibility and resolution are checked later. */
export interface ExtractedListCopy {
	readonly kind: 'copy';
	readonly expressionText: string;
}

/** Ordered local entries and copy calls, before validation, duplicate precedence or copy expansion. */
export interface ExtractedList {
	readonly items: readonly (ExtractedListEntry | ExtractedListCopy)[];
}

/** Structured source content saved on an attribute before expression parsing and semantic validation. */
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
