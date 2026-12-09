# Web Interactive CYOA

Web Interactive CYOA (WIC) is a browser library that allows designers to build reusable HTML structures and configure relationship behaviors between them. The designer owns the HTML and CSS, allowing them to produce any webpage layout and style they envision.

See examples in [examples directory](examples/) and open them in your browser to see them in action and learn how to use WIC.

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

Create directory `./playground` and create file `./playground/index.html` then run.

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

The build checks TypeScript and produces one self-contained, minified IIFE:

```text
dist/wic.min.js
```

The build also refreshes the bundle inside `<script id="wic-bundle">` in HTML files under `examples/`. Keep that script in `<head>` to hold the first paint through initialization. Open [Tutorial 1](examples/tutorial1.html) directly in the browser to try the single-file example offline.

## Verification

Run the syntax tests, from simple expressions through inheritance and configuration:

```sh
bun run test:syntax
```

These use Bun without a browser. Failed prerequisite stages block more complex
dependent stages; independent branches continue.

Check TypeScript independently:

```sh
bun run typecheck
```

For Chromium installation, test commands, coverage, and known gaps, see the
[testing guide](docs/testing.md).
