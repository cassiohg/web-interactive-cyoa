import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes } from 'parse5';
import Prism from 'prismjs';
import { defineConfig, type Plugin } from 'vite';

const bundleName = 'wic.min.js';
const learnDirectory = fileURLToPath(new URL('./learn/', import.meta.url));
const embeddedScript = /<script id="wic-bundle">[\s\S]*?([ \t]*<\/script>)/;

function hasClass(element: DefaultTreeAdapterTypes.Element, name: string): boolean {
	return element.attrs.some(attr => attr.name === 'class' && attr.value.split(/[\t\n\f\r ]+/).includes(name));
}

function readCodeText(element: DefaultTreeAdapterTypes.Element): string | undefined {
	let text = '';
	for (const child of element.childNodes) {
		if (defaultTreeAdapter.isTextNode(child)) {
			text += child.value;
			continue;
		}
		// Unwrap spans written by a previous build. Leave samples containing other HTML as authored.
		if (!defaultTreeAdapter.isElementNode(child) || child.tagName !== 'span' || !hasClass(child, 'token')) return;
		const nested = readCodeText(child);
		if (nested === undefined) return;
		text += nested;
	}
	return text;
}

function escapeTokenText(token: string | Prism.Token): string | Prism.Token {
	// Escape tokens without normalizing spaces so the displayed source survives the build.
	if (typeof token === 'string') return token.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
	const { content } = token;
	token.content = Array.isArray(content) ? content.map(escapeTokenText) : escapeTokenText(content);
	return token;
}

function trimDemoIndentation(source: string): string {
	const markup = source.replace(/^[\t ]*\r?\n|\r?\n[\t ]*$/g, '');
	let sharedIndent: string | undefined;
	// Remove the tabs and spaces shared by all nonblank lines so nested indentation stays relative.
	for (const [indent] of markup.matchAll(/^[\t ]*(?=[^\t \r\n])/gm)) {
		sharedIndent ??= indent;
		while (!indent.startsWith(sharedIndent)) sharedIndent = sharedIndent.slice(0, -1);
		if (!sharedIndent) return markup;
	}
	return sharedIndent ? markup.replace(new RegExp(`^${sharedIndent}`, 'gm'), '') : markup;
}

function highlightExampleCode(html: string, path: string): string {
	const document = parse(html, { sourceCodeLocationInfo: true });
	const elements = new Map<string, DefaultTreeAdapterTypes.Element>();
	const blocks: { element: DefaultTreeAdapterTypes.Element; start: number; end: number }[] = [];
	function visit(node: DefaultTreeAdapterTypes.ParentNode): void {
		for (const child of node.childNodes) {
			if (!defaultTreeAdapter.isElementNode(child)) continue;
			const id = child.attrs.find(attr => attr.name === 'id')?.value;
			if (id && !elements.has(id)) elements.set(id, child);
			if (node.nodeName !== 'pre' || child.tagName !== 'code' || !hasClass(child, 'language-html')) {
				visit(child);
				continue;
			}
			const { startTag, endTag } = child.sourceCodeLocation ?? {};
			if (!startTag || !endTag) continue;
			blocks.push({ element: child, start: startTag.endOffset, end: endTag.startOffset });
		}
	}
	visit(document);

	// Read samples from the original file. Replace code block contents from the last block to the first.
	let updated = html;
	for (const { element, start, end } of blocks.sort((a, b) => b.start - a.start)) {
		const id = element.attrs.find(attr => attr.name === 'data-example')?.value;
		let source: string | undefined;
		if (id === undefined) {
			source = readCodeText(element);
		} else {
			const { startTag, endTag } = elements.get(id)?.sourceCodeLocation ?? {};
			if (!startTag || !endTag) {
				console.warn(`${path}: data-example="${id}" needs an element with that ID and an explicit closing tag.`);
				continue;
			}
			const sourceStart = startTag.endOffset;
			const sourceEnd = endTag.startOffset;
			if (blocks.some(block => block.start >= sourceStart && block.end <= sourceEnd)) {
				console.warn(`${path}: data-example="${id}" must point to demo markup outside the code blocks.`);
				continue;
			}
			source = trimDemoIndentation(html.slice(sourceStart, sourceEnd));
		}
		if (source === undefined) continue;
		const tokens = Prism.tokenize(source, Prism.languages.markup!);
		const markup = Prism.Token.stringify(tokens.map(escapeTokenText), 'markup');
		updated = updated.slice(0, start) + markup + updated.slice(end);
	}
	return updated;
}

const buildLearnPages: Plugin = {
	name: 'wic-build-learn-pages',
	apply: 'build',
	async writeBundle(options, output) {
		const bundle = output[bundleName];
		if (bundle?.type !== 'chunk' || !options.dir) return;
		if (/<\/script[\t\n\f\r />]/i.test(bundle.code)) {
			this.error(`${bundleName} contains a sequence that would close an inline script.`);
		}

		// Build the release copies alongside the bundle, preserving the source directory structure.
		const code = bundle.code.trimEnd();
		const outputDirectory = join(options.dir, 'learn');
		const entries = await readdir(learnDirectory, { recursive: true, withFileTypes: true })
			.catch((error: NodeJS.ErrnoException) => {
				if (error.code === 'ENOENT') return [];
				throw error;
			});
		for (const entry of entries) {
			const isHtml = entry.name.endsWith('.html');
			if (!entry.isFile() || (!isHtml && !entry.name.endsWith('.css'))) continue;
			const path = join(entry.parentPath, entry.name);
			let contents: Buffer | string = await readFile(path);
			if (isHtml) {
				const highlighted = highlightExampleCode(contents.toString('utf8'), path);
				contents = highlighted.replace(embeddedScript, (_match, closing) => `<script>\n${code}\n${closing}`);
			}

			// Publish the file at its destination only after its contents have been written in full.
			const destination = join(outputDirectory, relative(learnDirectory, path));
			await mkdir(dirname(destination), { recursive: true });
			const temporaryPath = `${destination}.${randomUUID()}.tmp`;
			try {
				await writeFile(temporaryPath, contents, { flag: 'wx' });
				await rename(temporaryPath, destination);
			} finally {
				await rm(temporaryPath, { force: true });
			}
		}
	},
};

export default defineConfig(({ command }) => ({
	root: command === 'serve' ? 'playground' : '.',
	plugins: [buildLearnPages],
	resolve: {
		// Keep the playground's source entry connected to the library outside the dev root.
		alias: {
			'/src': fileURLToPath(new URL('./src', import.meta.url)),
		},
	},
	server: {
		port: 3000,
		open: '/',
	},
	build: {
		// Generate syntax supported by WIC's minimum browser version.
		target: 'chrome132',
		minify: true,
		lib: {
			entry: 'src/index.ts',
			name: 'WIC',
			formats: ['iife'],
			fileName: () => bundleName,
		},
	},
}));
