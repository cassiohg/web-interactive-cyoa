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
