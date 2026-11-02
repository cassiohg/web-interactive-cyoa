import { describe, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import type { RuntimeComponentResult } from './fixtures/runtime-component.ts';

describe('prepared runtime services', () => {
	test.each([false, true])('retains the initial state-change setting %j across consumers and DOM edits', enabled => {
		// Give each initial mode a fresh module lifetime without resetting the real module or adding a factory.
		const fixture = fileURLToPath(new URL('./fixtures/runtime-component.ts', import.meta.url));
		const child = Bun.spawnSync({
			cmd: [process.execPath, fixture, String(enabled)],
			stdout: 'pipe', stderr: 'pipe',
			timeout: 5000, killSignal: 'SIGKILL',
		});
		expect({ exitCode: child.exitCode, stderr: child.stderr.toString() }).toEqual({ exitCode: 0, stderr: '' });
		const result = JSON.parse(child.stdout.toString()) as RuntimeComponentResult;

		// The prepared context uses the page document, first debug element and one allocator across consumers.
		expect(result.correctDocument).toBe(true);
		expect(result.sameContext).toBe(true);
		expect(result.ids).toEqual(['section_1', 'div_2', 'section_3']);
		expect(result.initialDebug).toEqual([{ keep: 't', state: enabled ? '1' : ' false ' }]);
		expect(result.settingsBefore).toEqual({ keepConfigurations: true, stateChange: enabled });
		expect(result.settingsAfter).toEqual(result.settingsBefore);
		expect(result.laterDebugRemains).toBe(true);

		// Required diagnostics retain the element and captured attributes after the source is edited and removed.
		expect(result.messages.error).toHaveLength(1);
		expect(result.messages.warn).toHaveLength(1);
		expect(result.messages.error[0]).toEqual(expect.arrayContaining([
			expect.objectContaining({
				source: {
					isOriginalElement: true, id: 'changed', isConnected: false, selected: 'true', scope: null,
				},
				attributeName: 'selected', attributeValue: 'invalid(',
				reason: 'Invalid state expression',
			}),
		]));
		expect(result.messages.warn[0]).toEqual(expect.arrayContaining([
			expect.objectContaining({
				source: {
					isOriginalElement: true, id: 'changed', isConnected: false, selected: 'true', scope: null,
				},
				attributeName: 'scope', attributeValue: 'ignored',
				reason: 'Values on scope are ignored',
			}),
		]));

		// Both consumers' optional messages follow the saved mode rather than the later reversed DOM flag.
		expect(result.messages.log).toHaveLength(enabled ? 2 : 0);
		if (enabled) {
			expect(result.messages.log[0]).toEqual(expect.arrayContaining([
				{ instanceId: 'section_1', state: 'selected', value: true },
			]));
			expect(result.messages.log[1]).toEqual(expect.arrayContaining([
				{ instanceId: 'div_2', state: 'selected', value: false },
			]));
		}
	});
});
