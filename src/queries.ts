/** Boolean operations accepted at the start of a query operation array. */
export type BooleanOperator = 'and' | 'or' | 'not' | '!and' | 'and!' | '!or' | 'or!';

/** Inequalities comparing a label value with a number or another label total. */
export type ComparisonOperator = 'lt' | 'gt' | 'lte' | 'gte' | 'eq' | 'neq';

/** One inequality and its static numeric operand or referenced label name. */
export type LabelComparison = [operator: ComparisonOperator, operand: number | string];

/** The shared JSON expression format for logic queries. */
export type QueryExpression =
	| string
	| [operator: BooleanOperator, ...operands: QueryExpression[]]
	| { [label: string]: LabelComparison };

const BOOLEAN_OPERATORS: readonly string[] = ['and', 'or', 'not', '!and', 'and!', '!or', 'or!'];
const COMPARISON_OPERATORS: readonly string[] = ['lt', 'gt', 'lte', 'gte', 'eq', 'neq'];

/**
 * Checks a decoded query value, as described in `docs/design.md#query-expressions`.
 *
 * @param value - One JSON-decoded query field from data-logic or data-common.
 * @param elementName - The owning element's HTML tag and optional ID, as formatted by logic initialization.
 * @param path - The expression location, starting with the attribute and query name, followed by keys and indices.
 * @returns The typed expression, or an Error identifying the element, query, and failing expression path.
 */
export function parseQueryValue(value: unknown, elementName: string, path: string): QueryExpression | Error {
	// Strings remain literal instance references; resolving IDs and inheritance belongs to the caller.
	if (typeof value === 'string') return value;

	// Parse only the operands an operation uses, so ignored trailing operands cannot invalidate not.
	if (Array.isArray(value)) {
		const operator: unknown = value[0];
		if (typeof operator !== 'string' || !BOOLEAN_OPERATORS.includes(operator)) {
			return new Error(
				`Invalid query at ${path}[0] on ${elementName}: expected a supported Boolean operator.`,
			);
		}
		if (operator === 'not' && value.length < 2) {
			return new Error(`Invalid query at ${path}[1] on ${elementName}: the not operation requires an expression.`);
		}

		const query: [BooleanOperator, ...QueryExpression[]] = [operator as BooleanOperator];
		const end = operator === 'not' ? 2 : value.length;
		// Keep original array indices in paths, including the operator at index zero.
		for (let index = 1; index < end; index++) {
			const expression = parseQueryValue(value[index], elementName, `${path}[${index}]`);
			if (expression instanceof Error) return expression;
			query.push(expression);
		}
		return query;
	}

	// Every comparison has exactly one inequality and one numeric or label-reference operand.
	if (value === null || typeof value !== 'object') {
		return new Error(
			`Invalid query at ${path} on ${elementName}: expected an instance ID, Boolean operation, or comparison object.`,
		);
	}

	const comparisons: [string, LabelComparison][] = [];
	for (const [label, comparison] of Object.entries(value)) {
		// Quoted keys distinguish literal label names containing dots, brackets, or quotes from path separators.
		const comparisonPath = `${path}[${JSON.stringify(label)}]`;
		if (!Array.isArray(comparison) || comparison.length !== 2) {
			return new Error(
				`Invalid query at ${comparisonPath} on ${elementName}: comparison must contain an inequality and one operand.`,
			);
		}
		const [operator, operand] = comparison;
		if (typeof operator !== 'string' || !COMPARISON_OPERATORS.includes(operator)) {
			return new Error(
				`Invalid query at ${comparisonPath}[0] on ${elementName}: expected a supported inequality.`,
			);
		}
		if (typeof operand !== 'string' && !(typeof operand === 'number' && Number.isFinite(operand))) {
			return new Error(
				`Invalid query at ${comparisonPath}[1] on ${elementName}: expected a finite number or label name.`,
			);
		}
		comparisons.push([label, [operator as ComparisonOperator, operand]]);
	}

	// Preserve all labels, including names such as __proto__, without deciding how their results combine.
	return Object.fromEntries(comparisons);
}
