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

	test('shares one sequence across tag names and checks collisions in each owner document', () => {
		const section = document.createElement('section');
		const otherDocument = document.implementation.createHTMLDocument();
		otherDocument.body.innerHTML = `<div id="my_choice_${next + 1}"></div>`;
		document.body.innerHTML = `<div id="my_choice_${next + 2}"></div>`;
		const choice = otherDocument.createElement('my-choice');
		const aside = document.createElement('aside');

		expect(allocateId(section)).toBe(`section_${next}`);
		expect(allocateId(choice)).toBe(`my_choice_${next + 2}`);
		expect(allocateId(aside)).toBe(`aside_${next + 3}`);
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

	test('skips reserved IDs that are absent from the document', () => {
		const section = document.createElement('section');
		const reserved = new Set([`section_${next + 1}`, `article_${next + 2}`]);
		document.body.innerHTML = `<div id="section_${next}"></div>`;

		expect(allocateId(section, reserved)).toBe(`section_${next + 2}`);
		expect(allocateId(document.createElement('article'), reserved)).toBe(`article_${next + 3}`);
	});

	test('preserves a generated ID while allocating distinct IDs for detached elements', () => {
		const section = document.createElement('section');
		const nextSection = document.createElement('section');
		expect(allocateId(section)).toBe(`section_${next}`);

		expect(allocateId(section)).toBe(`section_${next}`);
		expect(section.id).toBe(`section_${next}`);
		expect(allocateId(nextSection)).toBe(`section_${next + 1}`);
		expect(nextSection.id).toBe(`section_${next + 1}`);
		expect(section.isConnected).toBe(false);
		expect(nextSection.isConnected).toBe(false);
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
});
