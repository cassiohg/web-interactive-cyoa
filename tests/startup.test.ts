import { describe, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import type { StartupComponentResult } from './fixtures/startup-component.ts';

describe('initial entry-point preparation', () => {
	test.each([false, true])('prepares the document once with keep-configurations=%j before load', keepConfigurations => {
		// Each child imports the real entry point against a fresh document and module lifetime.
		const fixture = fileURLToPath(new URL('./fixtures/startup-component.ts', import.meta.url));
		const child = Bun.spawnSync({
			cmd: [process.execPath, fixture, String(keepConfigurations)],
			stdout: 'pipe', stderr: 'pipe',
			timeout: 5000, killSignal: 'SIGKILL',
		});
		expect({ exitCode: child.exitCode, stderr: child.stderr.toString() }).toEqual({ exitCode: 0, stderr: '' });
		const result = JSON.parse(child.stdout.toString()) as StartupComponentResult;

		// Startup saves the first debug settings before expansion, leaving copied debug nodes unevaluated.
		expect(result.settings).toEqual({ keepConfigurations, stateChange: false });
		expect(result.loadPending).toBe(true);
		expect(result.initialDebugConnected).toBe(keepConfigurations);
		expect(result.otherInitialDebugConnected).toBe(false);
		expect(result.debugCount).toBe(keepConfigurations ? 3 : 2);
		expect(result.copiedDebugSettings).toEqual([String(!keepConfigurations), String(!keepConfigurations)]);

		// Startup applies defaults, direct replacements and scope substitution using the saved cleanup setting.
		expect(result.instances).toEqual([1, 2].map(number => ({
			id: `my-card_${number}`,
			title: number === 1 ? 'Authored title' : 'Default title',
			lock: keepConfigurations ? "selected('world_zone__peer')" : null,
			selected: keepConfigurations ? 'points += 2' : null,
			heading: number === 1 ? 'Replacement heading' : 'Default heading',
			paragraph: 'Default body',
			scope: keepConfigurations,
			innerId: `my_card_${number}__inner`,
			innerScope: keepConfigurations,
			innerDirective: keepConfigurations,
			counterId: `my_card_${number}__inner__counter`,
			counterExpression: keepConfigurations ? `selected('my_card_${number}__inner__pick') ? 1 : 0` : null,
			link: `#my_card_${number}__inner__pick`,
			linkDirective: keepConfigurations,
			unlisted: '@literal',
		})));
		expect(result.outerScope).toBe(keepConfigurations);
		expect(result.allocatedAfterStartup).toBe('aside_3');
		expect(result.nativeContentInert).toBe(true);
		expect(result.definitionUnchanged).toBe(true);

		// Cached entry imports preserve expanded identities and content without preparing ordinary later insertions.
		expect(result.repeatedImportCached).toBe(true);
		expect(result.originalNodesUnchanged).toBe(true);
		expect(result.originalMarkupUnchanged).toBe(true);
		expect(result.laterInstanceUntouched).toBe(true);
		expect(result.messages).toEqual({ error: [], warn: [], log: [] });
	});
});
