import { Window } from 'happy-dom';
import { allocateId } from '../../src/id-allocator.ts';

/** Serializable observations of the real entry point in one isolated page/module lifetime. */
export interface StartupComponentResult {
	settings: { keepConfigurations: boolean; stateChange: boolean };
	loadPending: boolean;
	initialDebugConnected: boolean;
	otherInitialDebugConnected: boolean;
	debugCount: number;
	copiedDebugSettings: (string | null)[];
	instances: {
		id: string;
		title: string | null;
		lock: string | null;
		selected: string | null;
		heading: string | null;
		paragraph: string | null;
		scope: boolean;
		innerId: string;
		innerScope: boolean;
		innerDirective: boolean;
		counterId: string;
		counterExpression: string | null;
		link: string | null;
		linkDirective: boolean;
		unlisted: string | null;
	}[];
	outerScope: boolean;
	allocatedAfterStartup: string;
	nativeContentInert: boolean;
	definitionUnchanged: boolean;
	repeatedImportCached: boolean;
	originalNodesUnchanged: boolean;
	originalMarkupUnchanged: boolean;
	laterInstanceUntouched: boolean;
	messages: Record<'error' | 'warn' | 'log', string[][]>;
}

const keepConfigurations = process.argv[2] === 'true';
const window = new Window();
const document = window.document as unknown as Document;
const originalConsole = { error: console.error, warn: console.warn, log: console.log };
const messages: StartupComponentResult['messages'] = { error: [], warn: [], log: [] };

try {
	// The fixture supplies DOM readiness while leaving native load pending for later initialization stages.
	Object.assign(globalThis, { window, document });
	Object.defineProperty(window.performance, 'getEntriesByType', {
		configurable: true,
		value: () => [{ domContentLoadedEventStart: 1, loadEventStart: 0 }],
	});
	document.body.innerHTML = `
		<wic-debug keep-configurations=" ${keepConfigurations ? 't' : 'false'} " state-change="false"></wic-debug>
		<wic-debug keep-configurations="${!keepConfigurations}" state-change="true"></wic-debug>
		<template id="my-card" scope title="Default title" lock="selected('@peer')" selected="points += 2">
			<h2><placeholder for="title">Default heading</placeholder></h2>
			<p><placeholder for="body">Default body</placeholder></p>
			<div id="@inner" scope wic-dynamic="id">
				<wic-counter id="@counter" expression="selected('@pick') ? 1 : 0"></wic-counter>
				<a href="#@pick" data-unlisted="@literal" wic-dynamic="href">Link</a>
			</div>
			<wic-debug keep-configurations="${!keepConfigurations}" state-change="true"></wic-debug>
			<template data-native>
				<my-card id="@dormant" scope>
					<span>Inert content</span>
				</my-card>
			</template>
		</template>
		<section id="world-zone" scope>
			<my-card title="Authored title">
				<replacement for="title"><strong>Replacement heading</strong></replacement>
			</my-card>
			<my-card></my-card>
		</section>
	`;
	const [initialDebug, otherInitialDebug] = Array.from(document.querySelectorAll('wic-debug'));
	const definition = document.querySelector<HTMLTemplateElement>('template#my-card')!;
	const definitionMarkup = definition.innerHTML;
	const outer = document.querySelector('section')!;
	const cards = Array.from(outer.querySelectorAll('my-card'));
	console.error = (...values: unknown[]) => { messages.error.push(values.map(String)); };
	console.warn = (...values: unknown[]) => { messages.warn.push(values.map(String)); };
	console.log = (...values: unknown[]) => { messages.log.push(values.map(String)); };

	// The actual entry point installs startup, and the shared runtime promise orders observations after its continuation.
	const entry = await import('../../src/index.ts');
	const { runtime } = await import('../../src/runtime.ts');
	const context = await runtime;
	await Promise.resolve();
	let loaded = false;
	void context.readiness.loaded.then(() => { loaded = true; });
	await Promise.resolve();

	// A later runtime consumer must continue the sequence consumed by both initially expanded instances.
	const allocated = document.createElement('aside');
	outer.append(allocated);
	const allocatedAfterStartup = allocateId(allocated);
	const expandedMarkup = cards.map(card => card.outerHTML);
	const headings = cards.map(card => card.querySelector('h2'));
	const counters = cards.map(card => card.querySelector('wic-counter'));
	const natives = cards.map(card => card.querySelector<HTMLTemplateElement>('template[data-native]'));
	const nativeChildren = natives.map(native => native?.content.querySelector('my-card'));

	// Ordinary insertion and a cached entry-point import must not initiate another document preparation.
	const later = document.createElement('my-card');
	later.setAttribute('scope', '');
	later.innerHTML = '<replacement for="title">Later heading</replacement>';
	outer.append(later);
	const laterMarkup = later.outerHTML;
	const repeatedEntry = await import('../../src/index.ts');
	await runtime;
	await Promise.resolve();

	// The fixture serializes identity observations here, retaining actual DOM references until this boundary.
	const result: StartupComponentResult = {
		settings: { ...context.debugSettings },
		loadPending: !loaded,
		initialDebugConnected: initialDebug!.isConnected,
		otherInitialDebugConnected: otherInitialDebug!.isConnected,
		debugCount: document.querySelectorAll('wic-debug').length,
		copiedDebugSettings: cards.map(card =>
			card.querySelector('wic-debug')?.getAttribute('keep-configurations') ?? null),
		instances: cards.map(card => {
			const inner = card.querySelector('div')!;
			const counter = card.querySelector('wic-counter')!;
			const link = card.querySelector('a')!;
			return {
				id: card.id,
				title: card.getAttribute('title'),
				lock: card.getAttribute('lock'),
				selected: card.getAttribute('selected'),
				heading: card.querySelector('h2')?.textContent ?? null,
				paragraph: card.querySelector('p')?.textContent ?? null,
				scope: card.hasAttribute('scope'),
				innerId: inner.id,
				innerScope: inner.hasAttribute('scope'),
				innerDirective: inner.hasAttribute('wic-dynamic'),
				counterId: counter.id,
				counterExpression: counter.getAttribute('expression'),
				link: link.getAttribute('href'),
				linkDirective: link.hasAttribute('wic-dynamic'),
				unlisted: link.getAttribute('data-unlisted'),
			};
		}),
		outerScope: outer.hasAttribute('scope'),
		allocatedAfterStartup,
		nativeContentInert: natives.every((native, index) => {
			const child = native?.content.querySelector('my-card');
			return child === nativeChildren[index] && child?.id === '@dormant'
				&& child.hasAttribute('scope') && child.children.length === 1
				&& child.firstElementChild?.localName === 'span' && child.textContent?.trim() === 'Inert content';
		}),
		definitionUnchanged: definition.innerHTML === definitionMarkup,
		repeatedImportCached: entry === repeatedEntry,
		originalNodesUnchanged: cards.every((card, index) => card.isConnected
			&& card.querySelector('h2') === headings[index] && card.querySelector('wic-counter') === counters[index]
			&& card.querySelector('template[data-native]') === natives[index]),
		originalMarkupUnchanged: cards.every((card, index) => card.outerHTML === expandedMarkup[index]),
		laterInstanceUntouched: later.outerHTML === laterMarkup && !later.hasAttribute('id'),
		messages,
	};
	process.stdout.write(JSON.stringify(result) + '\n');
} catch (error) {
	// The fixture reports import or observation failures on stderr so the parent test fails before parsing JSON.
	originalConsole.error(error);
	process.exitCode = 1;
} finally {
	// The fixture restores console methods and closes its owned DOM even when startup or observation fails.
	console.error = originalConsole.error;
	console.warn = originalConsole.warn;
	console.log = originalConsole.log;
	await window.happyDOM.close();
}
