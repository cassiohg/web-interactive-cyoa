import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import type { Mock } from 'bun:test';
import { Window } from 'happy-dom';
import { createDiagnostics } from '../src/diagnostics.ts';

describe('createDiagnostics', () => {
	let errorSpy: Mock<typeof console.error>;
	let warnSpy: Mock<typeof console.warn>;
	let logSpy: Mock<typeof console.log>;

	beforeEach(() => {
		// Capture each console channel without printing expected diagnostics.
		errorSpy = spyOn(console, 'error').mockImplementation(() => {});
		warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
		logSpy = spyOn(console, 'log').mockImplementation(() => {});
	});

	afterEach(() => {
		// Restore only the spies owned by this suite.
		errorSpy.mockRestore();
		warnSpy.mockRestore();
		logSpy.mockRestore();
	});

	test.each([false, true])('reports configuration errors with debug enabled = %j', enabled => {
		// Supply the complete authored value, including the part that was accepted.
		const source = {
			elementId: 'choice-7',
			elementTagName: 'my-choice',
			attributeName: 'selectable',
			attributeValue: "selected('first') && invalid('second')",
		};
		createDiagnostics(enabled).error({ source, reason: 'Unknown function: invalid' });

		// Required context remains inspectable on the error channel in either debug mode.
		expect(errorSpy).toHaveBeenCalledTimes(1);
		expect(errorSpy.mock.calls[0]).toEqual(expect.arrayContaining([
			expect.objectContaining({ source, reason: 'Unknown function: invalid' }),
		]));
		expect(warnSpy).not.toHaveBeenCalled();
		expect(logSpy).not.toHaveBeenCalled();
	});

	test('reports configuration warnings with debug disabled', () => {
		// Warning visibility does not depend on optional state-change logging.
		const source = {
			elementId: 'choice-2', elementTagName: 'section', attributeName: 'scope', attributeValue: 'ignored-value',
		};
		createDiagnostics(false).warn({ source, reason: 'The scope attribute ignores its value' });

		// Preserve warning context on its own console channel.
		expect(warnSpy).toHaveBeenCalledTimes(1);
		expect(warnSpy.mock.calls[0]).toEqual(expect.arrayContaining([
			expect.objectContaining({ source, reason: 'The scope attribute ignores its value' }),
		]));
		expect(errorSpy).not.toHaveBeenCalled();
		expect(logSpy).not.toHaveBeenCalled();
	});

	test.each(['error', 'warn'] as const)('reports %s when optional diagnostic fields are absent', channel => {
		// A detector may have only the saved source and a reason.
		const source = channel === 'error'
			? { elementId: '', elementTagName: 'wic-counter', attributeName: 'expression', attributeValue: null }
			: { elementId: '', elementTagName: 'section', attributeName: 'scope', attributeValue: 'ignored-value' };
		const reason = channel === 'error' ? 'Required attribute is missing' : 'The scope attribute ignores its value';
		createDiagnostics(false)[channel]({ source, reason });

		// Missing offending-part and details fields must not interrupt reporting.
		const output = channel === 'error' ? errorSpy : warnSpy;
		expect(output).toHaveBeenCalledTimes(1);
		expect(output.mock.calls[0]).toEqual(expect.arrayContaining([
			expect.objectContaining({ source, reason }),
		]));
	});

	test('distinguishes a missing attribute from an authored empty value', () => {
		// Report the two source values through the same reporter.
		const diagnostics = createDiagnostics(false);
		for (const attributeValue of [null, '']) {
			diagnostics.error({
				source: { elementId: 'counter-3', elementTagName: 'wic-counter', attributeName: 'expression', attributeValue },
				reason: 'Expression is unavailable',
			});
		}

		// Neither null nor the empty string may be replaced with the other.
		expect(errorSpy).toHaveBeenCalledTimes(2);
		for (const [index, attributeValue] of [null, ''].entries()) {
			expect(errorSpy.mock.calls[index]).toEqual(expect.arrayContaining([
				expect.objectContaining({
					source: { elementId: 'counter-3', elementTagName: 'wic-counter', attributeName: 'expression', attributeValue },
				}),
			]));
		}
	});

	test('preserves the offending part and structured details without serialization', () => {
		// Supply detector-owned argument and cycle information as structured data.
		const details = {
			resolvedArguments: ['choice-b', 'selectable'],
			cycleParticipants: ['choice-a.selectable', 'choice-b.selectable'],
		};
		createDiagnostics(false).error({
			source: {
				elementId: 'choice-a',
				elementTagName: 'my-choice',
				attributeName: 'selectable',
				attributeValue: "true && copy('choice-b', 'selectable')",
			},
			reason: 'Copy cycle',
			offendingPart: "copy('choice-b', 'selectable')",
			details,
		});

		// Nested values must remain inspectable rather than becoming a formatted string.
		expect(errorSpy).toHaveBeenCalledTimes(1);
		expect(errorSpy.mock.calls[0]).toEqual(expect.arrayContaining([
			expect.objectContaining({ offendingPart: "copy('choice-b', 'selectable')", details }),
		]));
	});

	test.each(['error', 'warn'] as const)('retains saved source context for later %s reports', async channel => {
		// The caller saves primitive source values before the DOM changes.
		const window = new Window();
		try {
			const attributeName = channel === 'error' ? 'selectable' : 'scope';
			const originalValue = channel === 'error' ? "selected('original-target')" : 'original-scope-value';
			const reason = channel === 'error' ? 'Original target is unavailable' : 'The scope attribute ignores its value';
			const element = window.document.createElement('section');
			element.id = 'original-choice';
			element.setAttribute(attributeName, originalValue);
			window.document.body.append(element);
			const source = {
				elementId: element.id,
				elementTagName: element.localName,
				attributeName,
				attributeValue: element.getAttribute(attributeName),
			};
			const diagnostics = createDiagnostics(false);
			const diagnostic = { source, reason };

			// Report after edits, attribute removal, and removal of the owning element.
			element.id = 'replacement-choice';
			element.setAttribute(attributeName, 'replacement-value');
			diagnostics[channel](diagnostic);
			element.removeAttribute(attributeName);
			diagnostics[channel](diagnostic);
			element.remove();
			diagnostics[channel](diagnostic);

			// Every later report retains the caller's saved ID, tag name and full attribute value.
			const output = channel === 'error' ? errorSpy : warnSpy;
			expect(output).toHaveBeenCalledTimes(3);
			for (const call of output.mock.calls) {
				expect(call).toEqual(expect.arrayContaining([
					expect.objectContaining({
						source: {
							elementId: 'original-choice',
							elementTagName: 'section',
							attributeName,
							attributeValue: originalValue,
						},
						reason,
					}),
				]));
			}
		} finally {
			// Release the isolated DOM even when an assertion fails.
			await window.happyDOM.close();
		}
	});

	test('emits every repeated identical error', () => {
		// Repeated detection remains observable even when the same diagnostic is reused.
		const diagnostics = createDiagnostics(false);
		const diagnostic = {
			source: {
				elementId: 'choice-4', elementTagName: 'my-choice', attributeName: 'selectable', attributeValue: 'invalid()',
			},
			reason: 'Unknown function',
		};
		diagnostics.error(diagnostic);
		diagnostics.error(diagnostic);
		diagnostics.error(diagnostic);

		// Reporting must not suppress duplicate errors.
		expect(errorSpy).toHaveBeenCalledTimes(3);
	});

	test('does not log state changes when disabled', () => {
		// Exercise both boolean transitions with optional logging disabled.
		const diagnostics = createDiagnostics(false);
		diagnostics.stateChange('choice-5', 'selected', true);
		diagnostics.stateChange('choice-5', 'selected', false);

		// Disabled state changes must be silent on all console channels.
		expect(logSpy).not.toHaveBeenCalled();
		expect(errorSpy).not.toHaveBeenCalled();
		expect(warnSpy).not.toHaveBeenCalled();
	});

	test.each([true, false])('logs an enabled state change with value %j', value => {
		// Supply a saved instance ID, state name, and boolean transition value.
		createDiagnostics(true).stateChange('choice-6', 'selected', value);

		// Both boolean values must remain visible with the instance and state context.
		expect(logSpy).toHaveBeenCalledTimes(1);
		expect(logSpy.mock.calls[0]).toEqual(expect.arrayContaining([
			expect.objectContaining({ instanceId: 'choice-6', state: 'selected', value }),
		]));
		expect(errorSpy).not.toHaveBeenCalled();
		expect(warnSpy).not.toHaveBeenCalled();
	});
});
