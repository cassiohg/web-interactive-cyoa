import { Window } from 'happy-dom';
import type { DebugSettings } from '../../src/debug-settings.ts';
import { diagnostics, type ConfigurationDiagnostic } from '../../src/diagnostics.ts';
import { allocateId } from '../../src/id-allocator.ts';

/** Serializable observations from one isolated page/module lifetime. */
export interface RuntimeComponentResult {
	settingsBefore: DebugSettings;
	settingsAfter: DebugSettings;
	correctDocument: boolean;
	sameContext: boolean;
	ids: string[];
	initialDebug: { keep: string | null; state: string | null }[];
	laterDebugRemains: boolean;
	messages: Record<'error' | 'warn' | 'log', unknown[][]>;
}

// Each process supplies one independent page; importing runtime must use its existing singleton API.
const enabled = process.argv[2] === 'true';
const window = new Window();
const document = window.document as unknown as Document;
const originalConsole = { error: console.error, warn: console.warn, log: console.log };
const messages: RuntimeComponentResult['messages'] = { error: [], warn: [], log: [] };

try {
	// Supply an already-loaded fixture. This tests service aggregation, not native lifecycle timing.
	Object.assign(globalThis, { window, document });
	Object.defineProperty(window.performance, 'getEntriesByType', {
		configurable: true,
		value: () => [{ domContentLoadedEventStart: 1, loadEventStart: 2 }],
	});
	document.body.innerHTML = `
		<wic-debug keep-configurations=" t " state-change="${enabled ? ' 1 ' : ' false '}"></wic-debug>
		<wic-debug state-change="${enabled ? 'false' : 'true'}"></wic-debug>
	`;
	console.error = (...values: unknown[]) => { messages.error.push(values); };
	console.warn = (...values: unknown[]) => { messages.warn.push(values); };
	console.log = (...values: unknown[]) => { messages.log.push(values); };

	// Install globals before the dynamic import evaluates the real runtime module.
	const { runtime } = await import('../../src/runtime.ts');
	const first = await runtime;
	const settingsBefore = { ...first.debugSettings };
	const initialDebug = [...document.querySelectorAll('wic-debug')].map(element => ({
		keep: element.getAttribute('keep-configurations'), state: element.getAttribute('state-change'),
	}));
	const source = document.createElement('section');
	source.setAttribute('selected', 'invalid(');
	source.setAttribute('scope', 'ignored');
	document.body.append(source);
	const firstId = allocateId(source);
	diagnostics.stateChange(firstId, 'selected', true);

	// Consumers capture source identity and configuration values before later DOM edits.
	const error: ConfigurationDiagnostic = {
		source,
		attributeName: 'selected',
		attributeValue: source.getAttribute('selected'),
		reason: 'Invalid state expression',
	};
	const warning: ConfigurationDiagnostic = {
		source,
		attributeName: 'scope',
		attributeValue: source.getAttribute('scope'),
		reason: 'Values on scope are ignored',
	};
	source.id = 'changed';
	source.setAttribute('selected', 'true');
	source.removeAttribute('scope');
	source.remove();
	const retained = document.querySelector('wic-debug')!;
	retained.setAttribute('keep-configurations', 'false');
	retained.setAttribute('state-change', enabled ? 'false' : 'true');
	const added = document.createElement('wic-debug');
	added.setAttribute('state-change', 'true');
	document.body.append(added);

	// A later consumer uses the same prepared services after edits and removal of the first allocated ID.
	const second = await runtime;
	const div = document.createElement('div');
	document.body.append(div);
	const secondId = allocateId(div);
	const nextSection = document.createElement('section');
	document.body.append(nextSection);
	const thirdId = allocateId(nextSection);
	diagnostics.error(error);
	diagnostics.warn(warning);
	diagnostics.stateChange(secondId, 'selected', false);
	// Encode source identity and current DOM state only at the child-process serialization boundary.
	const serializeMessage = (values: unknown[]): unknown[] => values.map(value => {
		if (typeof value !== 'object' || value === null || !('source' in value)) return value;
		const diagnostic = value as ConfigurationDiagnostic;
		return {
			...diagnostic,
			source: {
				isOriginalElement: diagnostic.source === source,
				id: diagnostic.source.id,
				isConnected: diagnostic.source.isConnected,
				selected: diagnostic.source.getAttribute('selected'),
				scope: diagnostic.source.getAttribute('scope'),
			},
		};
	});
	const result: RuntimeComponentResult = {
		settingsBefore,
		settingsAfter: { ...second.debugSettings },
		correctDocument: first.document === document && second.document === document,
		sameContext: first === second,
		ids: [firstId, secondId, thirdId],
		initialDebug,
		laterDebugRemains: retained.isConnected && added.isConnected,
		messages: {
			error: messages.error.map(serializeMessage),
			warn: messages.warn.map(serializeMessage),
			log: messages.log,
		},
	};
	process.stdout.write(JSON.stringify(result) + '\n');
} finally {
	// Keep console capture local and close the process-owned DOM even when preparation fails.
	console.error = originalConsole.error;
	console.warn = originalConsole.warn;
	console.log = originalConsole.log;
	await window.happyDOM.close();
}
