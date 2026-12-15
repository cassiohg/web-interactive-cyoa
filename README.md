# Web Interactive CYOA

Web Interactive CYOA (WIC) is a browser library that allows designers to build reusable HTML structures and configure relationship behaviors between them. The designer owns the HTML and CSS, allowing them to produce any webpage layout and style they envision. WIC is an invitation to enter the world of HTML design, so designers could steer away of static image design using image editors, which will give them the possibility to add interactivity without having to write code.

Learn to use WIC with the files in [learn](learn/), including the [API reference](learn/api.html). [Build the pages](#build) to open them in your browser.

If you want a agent helping you in how to use WIC, provide [Authoring Guide for Agents](docs/authoring-guide-for-agents.md) to their context.

## Use on a page

Build the library, then include the generated bundle in the page's `<head>`.

```html
<script src="wic.min.js"></script>
```

The bundle includes Solid and starts automatically after HTML parsing. In `<head>`, a plain `<script>` holds the first paint until WIC finishes initial setup, whether it embeds the bundle or loads it with `src`. At the end of `<body>`, the same tag lets the browser show the page during setup. For an external script in `<head>` that uses `async` or `defer`, add `blocking="render"` to hold the first paint through setup. A consuming site needs no package manager or application JavaScript.

# Development

Point this project's root directory to the agent's context so it can find the [agent guide](AGENTS.MD) and them find all relevant files to fill their context.

## Run a playground

Create directory `./playground` and create file `./playground/index.html`, then run.

```sh
bun install
bun run dev
```

Vite serves `playground/index.html` at `/` as a manual exercise page with
representative designer markup. Library code starts at `src/index.ts`.

## Build

```sh
bun run build
```

The build checks TypeScript and writes the release files under `dist/`.

- `dist/wic.min.js` is the minified WIC bundle for designers to include in their own pages.
- `dist/learn/examples.html` is a set of working examples.
- `dist/learn/api.html` is the API reference.
- `dist/learn/learn.css` is the stylesheet used by both pages.

Keep `learn.css` next to the HTML files to open either page directly in your browser offline. Build from the release tag and attach the bundle and all three files from `dist/learn/` as GitHub Release assets.

### Examples and API reference

The Vite build publishes the HTML and CSS files from `learn/` to `dist/learn/`. It copies CSS files as authored and highlights code blocks in HTML files. Put an empty `<script id="wic-bundle"></script>` in the page’s `<head>`. The build replaces it with a plain inline `<script>` containing the WIC bundle.

Write each live demo as ordinary HTML inside an element with an ID. Set `data-example` on the `<code class="language-html">` block inside `<pre>` to that ID. The build copies and highlights the demo element’s contents. For a standalone snippet, put escaped HTML directly inside `<code class="language-html">`. The shared stylesheet colors the generated tokens.

## Verification

Check TypeScript and run the source tests.

```sh
bun run test
```

Check TypeScript independently.

```sh
bun run typecheck
```

For Chrome setup and browser checks, see the [testing guide](docs/test.md).
