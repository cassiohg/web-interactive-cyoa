# WIC

WIC is a browser library that adds declarative behavior to designer-authored
HTML. It uses Solid 2 reactivity internally but does not render or own the web
page.

The project objectives, terminology, implemented behavior, and planned
reactivity model are defined in [`docs/design.md`](docs/design.md).

## Development

```sh
bun install
bun run dev
```

The root `index.html` is an exercise page written in the same style as a page
that would consume WIC. Library code starts at `src/index.ts`.

## Tests

Install the Chromium browser used by Playwright once after installing dependencies:

```sh
bun run --bun playwright install chromium
```

Run the end-to-end tests:

```sh
bun run test:e2e
```

The command rebuilds the library, starts a local test server, and opens the HTML
fixtures in headless Chromium. The fixtures load `dist/wic.min.js` as a deferred
script so the tests cover automatic startup and the distributed library.
Focused feature tests run before their dependent integration tests. If a feature
fails, dependent projects do not run, while independent branches continue.
The [test plan](docs/testing.md) lists the hierarchy, coverage, and example
guidelines. Test TypeScript is included in `bun run typecheck`.

To run one feature together with its prerequisites:

```sh
bun run test:e2e --project=nested-scope
```

## Build

```sh
bun run build
```

The production artifact is a self-contained, minified browser bundle:

```text
dist/wic.min.js
```

It is intended to be added to an ordinary website without requiring the site
designer to install Solid or write JavaScript:

```html
<script defer src="wic.min.js"></script>
```
