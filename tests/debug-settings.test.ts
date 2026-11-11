import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { initializeDebugSettings } from '../src/debug-settings.ts';

describe('initializeDebugSettings', () => {
	let window: Window;
	let document: Document;

	beforeEach(() => {
		window = new Window();
		// Happy DOM's declarations differ from lib.dom; bridge only at the fixture boundary.
		document = window.document as unknown as Document;
	});

	afterEach(async () => {
		await window.happyDOM.close();
	});

	test('disables both settings when no debug element exists', () => {
		// An ordinary page supplies no debug configuration.
		document.body.innerHTML = '<section id="choice"></section>';

		// Both flags use their disabled defaults.
		expect(initializeDebugSettings(document)).toEqual({ keepConfigurations: false, stateChange: false });
		expect(document.getElementById('choice')?.isConnected).toBe(true);
	});

	test.each([
		{ label: 'absent', value: null, enabled: false },
		{ label: 'empty', value: '', enabled: true },
		{ label: 'true', value: 'true', enabled: true },
		{ label: 't', value: 't', enabled: true },
		{ label: '1', value: '1', enabled: true },
		{ label: 'false', value: 'false', enabled: false },
		{ label: '0', value: '0', enabled: false },
		{ label: 'uppercase TRUE', value: 'TRUE', enabled: false },
		{ label: 'leading-space true', value: ' true', enabled: true },
		{ label: 'trailing-space true', value: 'true ', enabled: true },
		{ label: 'padded true', value: '\ttrue ', enabled: true },
		{ label: 'padded t', value: ' t ', enabled: true },
		{ label: 'padded 1', value: ' 1 ', enabled: true },
		{ label: 'whitespace-only', value: '\t \n', enabled: true },
	])('interprets both debug attributes as $enabled for $label values', ({ value, enabled }) => {
		// Supply the same exact DOM value to both flags, or leave both attributes absent.
		const debug = document.createElement('wic-debug');
		if (value !== null) {
			debug.setAttribute('keep-configurations', value);
			debug.setAttribute('state-change', value);
		}
		document.body.append(debug);

		// Trim before evaluation and write accepted values back without changing their spelling.
		expect(initializeDebugSettings(document)).toEqual({ keepConfigurations: enabled, stateChange: enabled });
		if (enabled) {
			expect(debug.isConnected).toBe(true);
			expect(debug.getAttribute('keep-configurations')).toBe(value?.trim());
			expect(debug.getAttribute('state-change')).toBe(value?.trim());
		}
	});

	test.each([
		{ keepConfigurations: true, stateChange: false },
		{ keepConfigurations: false, stateChange: true },
	])('keeps flags independent for $keepConfigurations / $stateChange', expected => {
		// Enable just one flag while leaving the other attribute absent.
		const debug = document.createElement('wic-debug');
		if (expected.keepConfigurations) {
			debug.setAttribute('keep-configurations', '');
		}
		if (expected.stateChange) {
			debug.setAttribute('state-change', '');
		}
		document.body.append(debug);

		// Neither flag supplies the value of its neighbor.
		expect(initializeDebugSettings(document)).toEqual(expected);
		if (expected.keepConfigurations) {
			// Keeping the element must not add the absent state-change attribute.
			expect(debug.hasAttribute('state-change')).toBe(false);
		}
	});

	test('uses the first element in document order even when it has no attributes', () => {
		// Create the enabling element first, then insert an unconfigured element ahead of it.
		document.body.innerHTML = '<section><wic-debug keep-configurations state-change></wic-debug></section>';
		const first = document.createElement('wic-debug');
		document.body.prepend(first);

		// Later settings cannot fill in absent attributes on the first element.
		expect(initializeDebugSettings(document)).toEqual({ keepConfigurations: false, stateChange: false });
		expect(document.querySelectorAll('wic-debug')).toHaveLength(0);
	});

	test('retains exactly the evaluated first element when configuration retention is enabled', () => {
		// Give later elements conflicting flags, including another retention request.
		document.body.innerHTML = `
			<wic-debug id="first" keep-configurations=" t " state-change=" false "></wic-debug>
			<section><wic-debug id="second" state-change></wic-debug></section>
			<wic-debug id="third" keep-configurations=" 1 " state-change=" true "></wic-debug>
		`;
		const first = document.getElementById('first');
		const second = document.getElementById('second');
		const third = document.getElementById('third');

		// The first supplies both settings and is the only debug element left connected.
		expect(initializeDebugSettings(document)).toEqual({ keepConfigurations: true, stateChange: false });
		expect(document.querySelectorAll('wic-debug')).toHaveLength(1);
		expect(document.querySelector('wic-debug')).toBe(first);
		expect(first?.isConnected).toBe(true);
		expect(second?.isConnected).toBe(false);
		expect(third?.isConnected).toBe(false);

		// Only enabled attributes on the retained first element receive trimmed text.
		expect(first?.getAttribute('keep-configurations')).toBe('t');
		expect(first?.getAttribute('state-change')).toBe(' false ');
		expect(third?.getAttribute('keep-configurations')).toBe(' 1 ');
		expect(third?.getAttribute('state-change')).toBe(' true ');
	});

	test('saves enabled state logging before removing all debug elements when retention is disabled', () => {
		// The evaluated element enables logging while a later element requests retention.
		document.body.innerHTML = `
			<wic-debug keep-configurations=" false " state-change=" t "></wic-debug>
			<wic-debug keep-configurations=" 1 " state-change=" true "></wic-debug>
		`;
		const debugElements = Array.from(document.querySelectorAll('wic-debug'));
		const settings = initializeDebugSettings(document);

		// Removing the elements must preserve the initial logging setting.
		expect(settings).toEqual({ keepConfigurations: false, stateChange: true });
		expect(document.querySelectorAll('wic-debug')).toHaveLength(0);
		for (const debug of debugElements) {
			expect(debug.isConnected).toBe(false);
		}

		// Removal does not write trimmed values back, including the enabled state-change value.
		expect(debugElements[0]?.getAttribute('keep-configurations')).toBe(' false ');
		expect(debugElements[0]?.getAttribute('state-change')).toBe(' t ');
		expect(debugElements[1]?.getAttribute('keep-configurations')).toBe(' 1 ');
		expect(debugElements[1]?.getAttribute('state-change')).toBe(' true ');
	});
});
