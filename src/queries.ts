/** Boolean operations accepted at the start of a query operation array. */
export type BooleanOperator = 'and' | 'or' | 'not' | '!and' | 'and!' | '!or' | 'or!';

/** Names available to a counter comparison. */
export type CounterInequalityName = 'lt' | 'gt' | 'lte' | 'gte' | 'eq' | 'neq';

/** A counter comparison containing an inequality name and a numeric operand or referenced counter label. */
export type CounterComparison = [inequality: CounterInequalityName, operand: number | string];

/** Alternate name for a counter comparison. */
export type CounterInequality = CounterComparison;

/** Actions that read instance state or include an ancestor's shared query. */
export type QueryAction = 'inherit' | 'selected' | 'hidden' | 'locked';

/** A validated action and target, optionally prefixed with Boolean negation. */
export type ActionExpression = `${QueryAction}:${string}` | `!${QueryAction}:${string}`;

/** The shared JSON expression format for logic queries. */
export type QueryExpression =
	| ActionExpression
	| [operator: BooleanOperator, ...operands: QueryExpression[]]
	| { [counterLabel: string]: CounterComparison };

const BOOLEAN_OPERATORS: readonly string[] = ['and', 'or', 'not', '!and', 'and!', '!or', 'or!'];
const COUNTER_INEQUALITY_NAMES: readonly string[] = ['lt', 'gt', 'lte', 'gte', 'eq', 'neq'];
const QUERY_ACTIONS: readonly string[] = ['inherit', 'selected', 'hidden', 'locked'];

/**
 * Checks a decoded query value, as described in `docs/design/logic-configuration.md#query-expressions`,
 * `docs/design/logic-configuration.md#query-actions` and
 * `docs/design/logic-configuration.md#counter-self-comparisons`.
 *
 * @param value - One JSON-decoded query field from data-logic or data-common.
 * @param elementName - The owning element's HTML tag and optional ID, as formatted by logic initialization.
 * @param path - The expression location, starting with the attribute and query name, followed by keys and indices.
 * @param resolveAction - Optional resolver receiving a checked action and its original path.
 * Returning undefined omits the action; omitting the resolver preserves the checked string.
 * @returns The surviving typed expression, or undefined when it is invalid. Errors are logged at their original paths.
 */
export function parseQueryValue(
	value: unknown,
	elementName: string,
	path: string,
	resolveAction?: (action: ActionExpression, path: string) => QueryExpression | undefined,
): QueryExpression | undefined {
	// Split at the first colon so an ID can itself contain colons. Target lookup follows syntax validation.
	if (typeof value === 'string') {
		const separator = value.indexOf(':');
		const action = value.slice(value.startsWith('!') ? 1 : 0, separator);
		const target = value.slice(separator + 1);
		if (separator < 0 || !QUERY_ACTIONS.includes(action)) {
			console.error(new Error(
				`Invalid query at ${path} on ${elementName}: expected a supported action:target or !action:target.`,
			));
			return;
		}
		if (target.length === 0 || target === '#' || (action !== 'inherit' && !target.startsWith('#'))) {
			const expected = action === 'inherit' ? 'an ancestor #ID or WIC tag name' : 'an instance #ID';
			console.error(new Error(`Invalid query at ${path} on ${elementName}: ${action} requires ${expected}.`));
			return;
		}
		const expression = value as ActionExpression;
		return resolveAction ? resolveAction(expression, path) : expression;
	}

	// Parse only the operands an operation uses, so ignored trailing operands cannot invalidate not.
	if (Array.isArray(value)) {
		const operator: unknown = value[0];
		if (typeof operator !== 'string' || !BOOLEAN_OPERATORS.includes(operator)) {
			console.error(new Error(
				`Invalid query at ${path}[0] on ${elementName}: expected a supported Boolean operator.`,
			));
			return;
		}

		const query: [BooleanOperator, ...QueryExpression[]] = [operator as BooleanOperator];
		const end = operator === 'not' ? Math.min(2, value.length) : value.length;
		// Inspect each used operand at its original index, retaining siblings after a syntax or target failure.
		for (let index = 1; index < end; index++) {
			const expression = parseQueryValue(value[index], elementName, `${path}[${index}]`, resolveAction);
			if (expression !== undefined) query.push(expression);
		}
		// A group without surviving operands is itself invalid, so its parent can omit it and continue.
		if (query.length === 1) {
			console.error(new Error(
				`Invalid query at ${path} on ${elementName}: the ${operator} operation requires at least one valid expression.`,
			));
			return;
		}
		return query;
	}

	// Every counter comparison has exactly one inequality name and one numeric or counter-reference operand.
	if (value === null || typeof value !== 'object') {
		console.error(new Error(
			`Invalid query at ${path} on ${elementName}: expected an action, Boolean operation, or counter comparison object.`,
		));
		return;
	}

	const comparisons: [string, CounterComparison][] = [];
	for (const [counterLabel, comparison] of Object.entries(value)) {
		// Quoted keys distinguish counter labels containing dots, brackets, or quotes from path separators.
		const comparisonPath = `${path}[${JSON.stringify(counterLabel)}]`;
		if (counterLabel === 'inherit') {
			console.error(new Error(
				`Invalid query at ${comparisonPath} on ${elementName}: inherit is reserved and cannot be a counter label.`,
			));
			continue;
		}
		if (!Array.isArray(comparison) || comparison.length !== 2) {
			console.error(new Error(
				`Invalid query at ${comparisonPath} on ${elementName}: ` +
				`counter comparison must contain a counter-inequality name and one operand.`,
			));
			continue;
		}
		const [inequality, operand] = comparison;
		if (typeof inequality !== 'string' || !COUNTER_INEQUALITY_NAMES.includes(inequality)) {
			console.error(new Error(
				`Invalid query at ${comparisonPath}[0] on ${elementName}: expected a supported counter inequality.`,
			));
			continue;
		}
		if (typeof operand !== 'string' && !(typeof operand === 'number' && Number.isFinite(operand))) {
			console.error(new Error(
				`Invalid query at ${comparisonPath}[1] on ${elementName}: expected a finite number or counter label.`,
			));
			continue;
		}
		if (operand === 'inherit') {
			console.error(new Error(
				`Invalid query at ${comparisonPath}[1] on ${elementName}: inherit is reserved and cannot be a counter label.`,
			));
			continue;
		}
		// A comparison cannot reference its own counter, regardless of its inequality or surrounding Boolean groups.
		if (operand === counterLabel) {
			console.error(new Error(
				`Invalid query at ${comparisonPath}[1] on ${elementName}: a counter cannot be compared with itself.`,
			));
			continue;
		}
		comparisons.push([counterLabel, [inequality as CounterInequalityName, operand]]);
	}

	// An empty counter-comparison object cannot contribute a Boolean result, whether authored empty or emptied by errors.
	if (comparisons.length === 0) {
		console.error(new Error(
			`Invalid query at ${path} on ${elementName}: ` +
			`a counter comparison object requires at least one valid counter comparison.`,
		));
		return;
	}

	// Preserve ordinary counter labels such as __proto__; evaluation remains separate from syntax checking.
	return Object.fromEntries(comparisons);
}
