# Web Interactive CYOA

Web Interactive CYOA (WIC) is a browser library that allows designers to build reusable HTML structures and configure relationship behaviors between them. The designer owns the HTML and CSS, allowing them to produce any webpage layout and style they envision. WIC is an invitation to enter the world of HTML design, so designers could steer away of static image design using image editors, which will give them the possibility to add interactivity without having to write code.

Learn how WIC works from the [example sources](examples/). [Build the examples](#build) to open standalone copies in your browser.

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
- `dist/examples/tutorial1.html` is the standalone tutorial. Open it directly in your browser to try it offline.

Build from the release tag and attach the bundle and built example HTML files as GitHub Release assets.

### Tutorials

Vite writes copies of the HTML files under `examples/` to `dist/examples/`, with WIC and the highlighted code embedded. Put an empty `<script id="wic-bundle"></script>` in the example's `<head>`. The build replaces it with a plain inline `<script>` containing the WIC bundle.

Inside the [examples directory](examples/), live demo are written as ordinary HTML inside an element with an ID. Adding `data-example` with that ID to the `<code class="language-html">` block shows the demo. The build copies and highlights the contents of the demo element. For a standalone snippet, put escaped HTML directly inside `<code class="language-html">`. The tutorial's inline stylesheet colors the tokens in both cases.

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
