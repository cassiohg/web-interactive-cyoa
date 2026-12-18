import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import type { Mock } from 'bun:test';
import { Window } from 'happy-dom';
import { diagnostics, setStateChangeLogging } from '../src/diagnostics.ts';

describe('diagnostics', () => {
	let errorSpy: Mock<typeof console.error>;
	let warnSpy: Mock<typeof console.warn>;
	let logSpy: Mock<typeof console.log>;
	let window: Window;
	let document: Document;

	beforeEach(() => {
		// Give every case real DOM elements and capture expected console diagnostics.
		window = new Window();
		document = window.document as unknown as Document;
		errorSpy = spyOn(console, 'error').mockImplementation(() => {});
		warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
		logSpy = spyOn(console, 'log').mockImplementation(() => {});
	});

	afterEach(async () => {
		// Restore only the spies owned by this suite.
		errorSpy.mockRestore();
		warnSpy.mockRestore();
		logSpy.mockRestore();
		setStateChangeLogging(false);
		await window.happyDOM.close();
	});

	test.each([false, true])('reports configuration errors with debug enabled = %j', enabled => {
		// Supply the complete authored value, including the part that was accepted.
		const source = document.createElement('my-choice');
		source.id = 'choice-7';
		const diagnostic = {
			source,
			attributeName: 'selectable',
			attributeValue: "selected('first') && invalid('second')",
			reason: 'Unknown function: invalid',
		};
		setStateChangeLogging(enabled);
		diagnostics.error(diagnostic);

		// The error channel carries the original diagnostic and its reason as text in either debug mode.
		expect(errorSpy).toHaveBeenCalledTimes(1);
		expect(errorSpy.mock.calls[0]?.[1]).toBe(diagnostic);
		expect(errorSpy.mock.calls[0]?.[2]).toBe(diagnostic.reason);
		expect(warnSpy).not.toHaveBeenCalled();
		expect(logSpy).not.toHaveBeenCalled();
	});

	test('reports configuration warnings with debug disabled', () => {
		// Warning visibility does not depend on optional state-change logging.
		const source = document.createElement('section');
		source.id = 'choice-2';
		const diagnostic = {
			source, attributeName: 'scope', attributeValue: 'ignored-value',
			reason: 'The scope attribute ignores its value',
		};
		diagnostics.warn(diagnostic);

		// Preserve warning context on its own console channel.
		expect(warnSpy).toHaveBeenCalledTimes(1);
		expect(warnSpy.mock.calls[0]).toEqual(expect.arrayContaining([
			diagnostic,
		]));
		expect(warnSpy.mock.calls[0]?.[1]).toBe(diagnostic);
		expect(errorSpy).not.toHaveBeenCalled();
		expect(logSpy).not.toHaveBeenCalled();
	});

	test.each(['error', 'warn'] as const)('reports %s when optional diagnostic fields are absent', channel => {
		// An attribute detector can omit offending-part and details fields.
		const source = document.createElement(channel === 'error' ? 'wic-show' : 'section');
		const attributeName = channel === 'error' ? 'expression' : 'scope';
		const attributeValue = channel === 'error' ? null : 'ignored-value';
		const reason = channel === 'error' ? 'Required attribute is missing' : 'The scope attribute ignores its value';
		diagnostics[channel]({ source, attributeName, attributeValue, reason });

		// Missing offending-part and details fields must not interrupt reporting.
		const output = channel === 'error' ? errorSpy : warnSpy;
		expect(output).toHaveBeenCalledTimes(1);
		expect(output.mock.calls[0]).toEqual(expect.arrayContaining([
			expect.objectContaining({ source, attributeName, attributeValue, reason }),
		]));
		expect((output.mock.calls[0]?.[1] as { source: Element }).source).toBe(source);
	});

	test('reports content diagnostics without attribute fields', () => {
		// Content-origin diagnostics need only the actual element and a reason.
		const source = document.createElement('section');
		const diagnostic = { source, reason: 'Invalid content' };
		diagnostics.error(diagnostic);

		// Reporting preserves the same object without adding absent attribute context.
		expect(errorSpy.mock.calls[0]?.[1]).toBe(diagnostic);
		expect(diagnostic).not.toHaveProperty('attributeName');
		expect(diagnostic).not.toHaveProperty('attributeValue');
	});

	test('distinguishes a missing attribute from an authored empty value', () => {
		// Report the two source values through the same reporter.
		const source = document.createElement('wic-show');
		source.id = 'counter-3';
		for (const attributeValue of [null, '']) {
			diagnostics.error({
				source, attributeName: 'expression', attributeValue,
				reason: 'Expression is unavailable',
			});
		}

		// Neither null nor the empty string may be replaced with the other.
		expect(errorSpy).toHaveBeenCalledTimes(2);
		for (const [index, attributeValue] of [null, ''].entries()) {
			expect(errorSpy.mock.calls[index]).toEqual(expect.arrayContaining([
				expect.objectContaining({
					source, attributeName: 'expression', attributeValue,
				}),
			]));
		}
	});

	test('preserves the offending part and structured details without serialization', () => {
		// Supply detector-owned address and cycle information as structured data.
		const cycle = ['choice-a.selectable', 'choice-b.selectable', 'choice-a.selectable'];
		const details = {
			id: 'choice-b', attribute: 'selectable', chain: cycle, cycle,
		};
		const source = document.createElement('my-choice');
		source.id = 'choice-a';
		diagnostics.error({
			source,
			attributeName: 'selectable',
			attributeValue: 'true && {choice-b:selectable}',
			reason: 'Copy cycle: ' + cycle.join(' -> '),
			offendingPart: '{choice-b:selectable}',
			details,
		});

		// Nested values must remain inspectable rather than becoming a formatted string.
		expect(errorSpy).toHaveBeenCalledTimes(1);
		expect(errorSpy.mock.calls[0]).toEqual(expect.arrayContaining([
			expect.objectContaining({ offendingPart: '{choice-b:selectable}', details }),
		]));
	});

	test.each(['error', 'warn'] as const)('retains the element and captured attributes for later %s reports', channel => {
		// Capture authored attributes while retaining the actual source element.
		const attributeName = channel === 'error' ? 'selectable' : 'scope';
		const originalValue = channel === 'error' ? "selected('original-target')" : 'original-scope-value';
		const reason = channel === 'error' ? 'Original target is unavailable' : 'The scope attribute ignores its value';
		const source = document.createElement('section');
		source.id = 'original-choice';
		source.setAttribute(attributeName, originalValue);
		document.body.append(source);
		const diagnostic = { source, attributeName, attributeValue: source.getAttribute(attributeName), reason };
		const output = channel === 'error' ? errorSpy : warnSpy;

		// Each report retains the original object while the element reflects its current DOM state.
		source.id = 'replacement-choice';
		source.setAttribute(attributeName, 'replacement-value');
		diagnostics[channel](diagnostic);
		expect((output.mock.calls[0]?.[1] as typeof diagnostic).source).toBe(source);
		expect((output.mock.calls[0]?.[1] as typeof diagnostic).source.id).toBe('replacement-choice');
		expect((output.mock.calls[0]?.[1] as typeof diagnostic).source.getAttribute(attributeName)).toBe('replacement-value');
		source.removeAttribute(attributeName);
		diagnostics[channel](diagnostic);
		expect((output.mock.calls[1]?.[1] as typeof diagnostic).source.getAttribute(attributeName)).toBeNull();
		source.remove();
		diagnostics[channel](diagnostic);
		expect((output.mock.calls[2]?.[1] as typeof diagnostic).source.isConnected).toBe(false);

		// Attribute context remains captured even after edits, attribute removal and element removal.
		expect(output).toHaveBeenCalledTimes(3);
		for (const call of output.mock.calls) {
			expect(call).toEqual(expect.arrayContaining([
				expect.objectContaining({ source, attributeName, attributeValue: originalValue, reason }),
			]));
			expect(call[1]).toBe(diagnostic);
			expect((call[1] as typeof diagnostic).source).toBe(source);
		}
	});

	test('emits every repeated identical error', () => {
		// Repeated detection remains observable even when the same diagnostic is reused.
		const source = document.createElement('my-choice');
		source.id = 'choice-4';
		const diagnostic = {
			source, attributeName: 'selectable', attributeValue: 'invalid()',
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
		diagnostics.stateChange('choice-5', 'selected', true);
		diagnostics.stateChange('choice-5', 'selected', false);

		// Disabled state changes must be silent on all console channels.
		expect(logSpy).not.toHaveBeenCalled();
		expect(errorSpy).not.toHaveBeenCalled();
		expect(warnSpy).not.toHaveBeenCalled();
	});

	test.each([true, false])('logs an enabled state change with value %j', value => {
		// Exercise the source element and saved ID fallback for the same transition.
		const source = document.createElement('my-choice');
		source.id = 'choice-6';
		setStateChangeLogging(true);
		diagnostics.stateChange(source.id, 'selected', value, source);
		diagnostics.stateChange(source.id, 'selected', value);

		// A single field identifies the instance in each message.
		expect(logSpy.mock.calls).toEqual([
			['[WIC] State change:', { source, state: 'selected', value }],
			['[WIC] State change:', { instanceId: 'choice-6', state: 'selected', value }],
		]);
		expect(logSpy.mock.calls[0]?.[1].source).toBe(source);
		expect(errorSpy).not.toHaveBeenCalled();
		expect(warnSpy).not.toHaveBeenCalled();
	});
});
