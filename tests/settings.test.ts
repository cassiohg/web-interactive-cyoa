import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from 'bun:test';
import { Window } from 'happy-dom';
import { initializeWicSettings } from '../src/settings.ts';
import { diagnostics } from '../src/diagnostics.ts';

describe('initializeWicSettings', () => {
	let window: Window;
	let document: Document;
	let errorSpy: Mock<typeof diagnostics.error>;

	beforeEach(() => {
		window = new Window();
		document = window.document as unknown as Document;
		errorSpy = spyOn(diagnostics, 'error').mockImplementation(() => {});
	});

	afterEach(async () => {
		errorSpy.mockRestore();
		await window.happyDOM.close();
	});

	function appendConfiguration(scope?: string, index?: string): Element {
		const element = document.createElement('wic-settings');
		if (scope !== undefined) element.setAttribute('@', scope);
		if (index !== undefined) element.setAttribute('$', index);
		document.body.append(element);
		return element;
	}

	test('uses defaults when no configuration element exists', () => {
		expect(initializeWicSettings(document, true)).toEqual({ scope: '@', index: '$' });
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('ignores later settings even when the first element supplies none', () => {
		document.body.innerHTML = `
			<wic-settings id="first"></wic-settings>
			<section><wic-settings @="§" $="invalid"></wic-settings></section>
		`;
		const first = document.getElementById('first');

		expect(initializeWicSettings(document, true)).toEqual({ scope: '@', index: '$' });
		expect(document.querySelectorAll('wic-settings')).toHaveLength(1);
		expect(document.querySelector('wic-settings')).toBe(first);
		expect(first?.hasAttribute('@')).toBe(false);
		expect(first?.hasAttribute('$')).toBe(false);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test.each([true, false])('saves literal Unicode strings with retention set to %j', keepConfigurations => {
		document.body.innerHTML = `
			<wic-settings @="é§" $="👩‍💻"></wic-settings>
			<wic-settings @="invalid"></wic-settings>
		`;
		const [first, second] = document.querySelectorAll('wic-settings');
		const settings = initializeWicSettings(document, keepConfigurations);

		expect(settings).toEqual({ scope: 'é§', index: '👩‍💻' });
		expect(first?.isConnected).toBe(keepConfigurations);
		expect(second?.isConnected).toBe(false);
		expect(first?.getAttribute('@')).toBe('é§');
		expect(first?.getAttribute('$')).toBe('👩‍💻');
		first?.removeAttribute('$');
		expect(settings.index).toBe('👩‍💻');
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('preserves distinct Unicode strings that normalize to the same value', () => {
		const scope = '\u2126';
		const index = '\u03a9';
		appendConfiguration(scope, index);

		expect(initializeWicSettings(document, true)).toEqual({ scope, index });
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('keeps an explicitly authored default without writing the other default', () => {
		const source = appendConfiguration('@');

		expect(initializeWicSettings(document, true)).toEqual({ scope: '@', index: '$' });
		expect(source.getAttribute('@')).toBe('@');
		expect(source.hasAttribute('$')).toBe(false);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test('uses defaults for bare and whitespace-only substitution settings and retains empty values', () => {
		document.body.innerHTML = '<wic-settings @ $="  "></wic-settings>';
		const source = document.querySelector('wic-settings');

		expect(initializeWicSettings(document, true)).toEqual({ scope: '@', index: '$' });
		expect(source?.getAttribute('@')).toBe('');
		expect(source?.getAttribute('$')).toBe('');
		expect(errorSpy).not.toHaveBeenCalled();
	});

	test.each([
		'§a', '§Z', '§0', '§9', '§_', '§.', '§-', '§+', '§*', '§/', '§^', '§%',
		'§?', '§!', '§&', '§=', '§|', '§>', '§<', '§(', '§)', '§{', '§}', '§,', '§;', '§:', '§\'', '§"',
		'§\\', '§#', '§[', '§]', '§~', ' §', '§\t§', '§\n', '§\u0085', '§\u00a0',
	])('rejects invalid scope substitution %j while accepting index substitution', scope => {
		const source = appendConfiguration(scope, '§');

		expect(initializeWicSettings(document, true)).toEqual({ scope: '@', index: '§' });
		expect(source.hasAttribute('@')).toBe(false);
		expect(source.getAttribute('$')).toBe('§');
		expect(errorSpy).toHaveBeenCalledTimes(1);
		expect(errorSpy.mock.calls[0]?.[0]).toMatchObject({ source, attributeName: '@', attributeValue: scope });
	});

	test.each(['~', '¶{', '¶}'])('rejects an invalid index setting independently: %j', index => {
		const source = appendConfiguration('§', index);

		expect(initializeWicSettings(document, true)).toEqual({ scope: '§', index: '$' });
		expect(source.getAttribute('@')).toBe('§');
		expect(source.hasAttribute('$')).toBe(false);
		expect(errorSpy).toHaveBeenCalledTimes(1);
		expect(errorSpy.mock.calls[0]?.[0]).toMatchObject({ source, attributeName: '$', attributeValue: index });
	});

	test('reports each invalid setting with its authored value', () => {
		const source = appendConfiguration('§,', '\\');

		expect(initializeWicSettings(document, true)).toEqual({ scope: '@', index: '$' });
		expect(source.hasAttribute('@')).toBe(false);
		expect(source.hasAttribute('$')).toBe(false);
		expect(errorSpy.mock.calls.map(([diagnostic]) => diagnostic)).toMatchObject([
			{ source, attributeName: '@', attributeValue: '§,' },
			{ source, attributeName: '$', attributeValue: '\\' },
		]);
	});

	test.each([
		{ scope: '§', index: '§' },
		{ scope: '👩', index: '👩‍💻' },
		{ scope: '👩‍💻', index: '👩' },
	])('rejects both authored settings for a conflicting pair $scope and $index', ({ scope, index }) => {
		const source = appendConfiguration(scope, index);

		expect(initializeWicSettings(document, true)).toEqual({ scope: '@', index: '$' });
		expect(source.hasAttribute('@')).toBe(false);
		expect(source.hasAttribute('$')).toBe(false);
		expect(errorSpy).toHaveBeenCalledTimes(1);
		expect(errorSpy.mock.calls[0]?.[0]).toMatchObject({ source, details: { scope, index } });
	});

	test('checks a pair with a default from an absent setting', () => {
		const source = appendConfiguration('$§');

		expect(initializeWicSettings(document, true)).toEqual({ scope: '@', index: '$' });
		expect(source.hasAttribute('@')).toBe(false);
		expect(source.hasAttribute('$')).toBe(false);
		expect(errorSpy).toHaveBeenCalledTimes(1);
		expect(errorSpy.mock.calls[0]?.[0]).toMatchObject({ source, details: { scope: '$§', index: '$' } });
	});

	test('checks a pair with a default from a rejected setting', () => {
		const source = appendConfiguration('invalid', '@§');

		expect(initializeWicSettings(document, true)).toEqual({ scope: '@', index: '$' });
		expect(source.hasAttribute('@')).toBe(false);
		expect(source.hasAttribute('$')).toBe(false);
		expect(errorSpy.mock.calls.map(([diagnostic]) => diagnostic)).toMatchObject([
			{ source, attributeName: '@', attributeValue: 'invalid' },
			{ source, details: { scope: '@', index: '@§' } },
		]);
	});
});
