# WIC

WIC is a TypeScript browser library for reusable HTML structures and declarative
behavior. It enhances designer-authored pages and uses Solid 2 for internal
reactivity. The designer owns the HTML and CSS.

The [technical feature map](docs/technical-design.md#feature-map) links to
current implementation status, distinguishing supported behavior from planned work.

## Use on a page

Build the library, then include the generated bundle in the page's `<head>`.

```html
<script async blocking="render" src="wic.min.js"></script>
```

The bundle includes Solid and starts automatically when the HTML has finished parsing. This script tag keeps the page hidden until WIC initializes the game. A consuming site needs no package manager or application JavaScript.

## Development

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

## Documentation

- [Agent guide](AGENTS.md): working agreements, delegation, and verification authorization.
- [Development guide](docs/development.md): implementation principles, tooling conventions, and code documentation.
- [Task handoff](docs/work-handoff.md): model assignments, task scope, and handoff procedures for all project work.
- [Design documentation](docs/design.md): ownership and navigation between the two design layers.
- [Behavioral specification](docs/behavior.md): objectives, terminology, observable rules, and open behavioral decisions.
- [Technical design](docs/technical-design.md): architecture, representations, algorithms, implementation status, and source pointers.
- [Testing guide](docs/testing.md): verification procedures and test conventions.
