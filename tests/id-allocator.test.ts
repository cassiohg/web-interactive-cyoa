import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { allocateId } from '../src/id-allocator.ts';
import { nextIdNumber } from './fixtures/id-sequence.ts';

describe('allocateId', () => {
	let window: Window;
	let document: Document;
	let next: number;

	beforeEach(() => {
		// Give each test its own DOM and record the next candidate in the shared sequence.
		window = new Window();
		// Happy DOM's declarations differ from lib.dom; bridge only at the fixture boundary.
		document = window.document as unknown as Document;
		next = nextIdNumber(document);
	});

	afterEach(async () => {
		// Close the isolated window and release any pending DOM work.
		await window.happyDOM.close();
	});

	test('uses the normalized HTML element name in generated IDs', () => {
		// Insert an element created with an uppercase HTML tag name.
		const section = document.createElement('SECTION');
		document.body.append(section);

		// The returned ID must also be stored and available through document lookup.
		expect(allocateId(section)).toBe(`section_${next}`);
		expect(section.id).toBe(`section_${next}`);
		expect(document.getElementById(`section_${next}`)).toBe(section);
	});

	test.each(['authored-id', ''])('preserves an authored ID of %j without consuming a number', authoredId => {
		// An explicit empty attribute is authored just like a nonempty ID.
		const authored = document.createElement('section');
		authored.setAttribute('id', authoredId);
		const generated = document.createElement('section');

		// Preserving an authored value must leave the first generated candidate available.
		expect(allocateId(authored)).toBe(authoredId);
		expect(authored.getAttribute('id')).toBe(authoredId);
		expect(allocateId(generated)).toBe(`section_${next}`);
	});

	test('shares one sequence across tag names, callers, and documents', () => {
		// Both consumers use the same allocator, including for an element from a second document.
		const firstConsumer = allocateId;
		const secondConsumer = allocateId;
		const section = document.createElement('section');
		const otherDocument = document.implementation.createHTMLDocument();
		const choice = otherDocument.createElement('my-choice');
		const aside = document.createElement('aside');

		// Every consumer and tag type advances the same sequence.
		expect(firstConsumer(section)).toBe(`section_${next}`);
		expect(secondConsumer(choice)).toBe(`my-choice_${next + 1}`);
		expect(firstConsumer(aside)).toBe(`aside_${next + 2}`);
	});

	test('skips occupied full IDs regardless of their elements and advances the shared sequence', () => {
		// Occupy two full section IDs. An article ID with the next number leaves that section candidate free.
		document.body.innerHTML = `
			<div id="section_${next}"></div>
			<p id="section_${next + 1}"></p>
			<aside id="article_${next + 2}"></aside>
		`;
		const section = document.createElement('section');
		const article = document.createElement('article');

		// Both skipped numbers are consumed, while a different full ID remains available.
		expect(allocateId(section)).toBe(`section_${next + 2}`);
		expect(allocateId(article)).toBe(`article_${next + 3}`);
	});

	test('preserves a generated ID on repeated requests without advancing the sequence', () => {
		// Allocate once, then request the same element through the retained allocator again.
		const section = document.createElement('section');
		const nextSection = document.createElement('section');
		expect(allocateId(section)).toBe(`section_${next}`);

		// Reusing an assigned ID leaves the next number available to another element.
		expect(allocateId(section)).toBe(`section_${next}`);
		expect(section.id).toBe(`section_${next}`);
		expect(allocateId(nextSection)).toBe(`section_${next + 1}`);
	});

	test('does not reuse a generated number after its element is removed', () => {
		// Allocate an ID in the document, then remove its owning element.
		const removed = document.createElement('section');
		document.body.append(removed);
		expect(allocateId(removed)).toBe(`section_${next}`);
		removed.remove();
		const replacement = document.createElement('section');

		// An absent old ID does not rewind the allocator's lifetime sequence.
		expect(document.getElementById(`section_${next}`)).toBeNull();
		expect(allocateId(replacement)).toBe(`section_${next + 1}`);
	});

	test('gives detached elements distinct IDs before either is inserted', () => {
		// Keep both elements outside document lookup while allocating their IDs.
		const first = document.createElement('section');
		const second = document.createElement('section');

		// The shared sequence guarantees uniqueness even without insertion.
		expect(allocateId(first)).toBe(`section_${next}`);
		expect(allocateId(second)).toBe(`section_${next + 1}`);
		expect(first.id).toBe(`section_${next}`);
		expect(second.id).toBe(`section_${next + 1}`);
		expect(first.isConnected).toBe(false);
		expect(second.isConnected).toBe(false);
	});
});
