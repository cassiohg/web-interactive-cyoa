# WIC testing guide

The Playwright suite contains DOM tests of the built library in Chromium and
query-parser tests that import source functions. Project dependencies in
`playwright.config.ts` schedule focused tests before dependent integration tests.

Public behavior and feature status are defined in the
[design specification](design.md). Working agreements, including when to run
verification, are in the [agent guide](../AGENTS.md#verification).

## Verification scope

- `bun run typecheck` checks library code, tests, and their configuration.
- `bun run build` checks TypeScript and builds the distributed library.
- `bun run test:e2e` runs the configured Playwright projects. Its server setup
  rebuilds the bundle before serving the browser fixtures.
- Changed public DOM behavior outside automated coverage needs a manual browser
  check using `index.html` or an appropriate fixture. The exercise page provides
  representative designer markup and styling.

## Running tests

After `bun install`, install the test browser once:

```sh
bun run --bun playwright install chromium
```

Run the complete hierarchy:

```sh
bun run test:e2e
```

Run one feature and its prerequisites:

```sh
bun run test:e2e --project=nested-scope
```

Run a named suite and its prerequisites:

```sh
bun run test:e2e --grep "Nested instances Forwarding"
```

For diagnosis only, `--no-deps` bypasses the prerequisites:

```sh
bun run test:e2e --project=nested-scope --no-deps
```

To select just one test by name without prerequisites:

```sh
bun run test:e2e --grep "preserves the instance id" --no-deps
```

Within the source, `test.only()` focuses a test and `test.describe.only()`
focuses a suite. Both honor project dependencies unless `--no-deps` is used.

## Execution and failure behavior

- Nested `test.describe()` blocks organize features in the source and reports.
- Each feature suite declares one tag, inherited by its tests, so every test
  belongs to exactly one project. Broader organizational suites stay untagged
  to avoid assigning their nested tests to several feature projects.
- A project runs only after every test in each prerequisite project passes.
- A failed prerequisite prevents its dependent projects from running, including
  indirect dependents. They remain unverified; they are not counted as passed.
- Independent branches continue running. Tests within a feature project are
  independent too; a failed attribute test does not suppress other attribute tests.
- Every test gets a fresh browser page. Prerequisites control scheduling, not
  shared DOM or state between tests.
- No global stop-on-first-failure setting or serial suite is used.
  Suite nesting organizes tests; project dependencies determine eligibility.

## Feature hierarchy

The table lists intended coverage and direct prerequisites; their own
prerequisites also run first. Project names are accepted by Playwright's
`--project` option. Known gaps are listed below.

| Project | Focused behavior | Direct prerequisites |
| --- | --- | --- |
| `queries` | Query syntax, Boolean operations, comparison shapes, and invalid inputs | None |
| `expansion` | Auto-start copies literal HTML into one instance | None |
| `attributes` | Five separate tests: defaults, overrides, class merging, excluded template ID, preserved instance ID | `expansion` |
| `selection` | Attribute opt-in, nearest clickable element, and initial selection; opt-in syntax and instance-only assertions are outdated | `expansion` |
| `selection-nesting` | Nearest clickable element handles nested clicks; opt-in syntax and passive-instance assertions are outdated | `selection`, `nesting` |
| `selection-lifecycle` | Existing tests assert obsolete runtime restart and disposal behavior; replacement coverage is pending | `selection` |
| `placeholder-defaults` | An unmatched placeholder unwraps into its default content | `expansion` |
| `replacement` | One named source replaces one destination with rich content | `expansion` |
| `repeated-placeholders` | One source fills repeated destinations with independent copies | `replacement` |
| `duplicate-replacements` | The last same-named source wins | `replacement` |
| `instance-isolation` | Two instances of one template retain different supplied values | `replacement` |
| `sibling-scope` | Different sibling templates reuse a placeholder name independently | `replacement` |
| `nesting` | Plain nested instances expand without placeholders | `expansion` |
| `declaration-order` | Plain nesting works with outer-first and inner-first declarations after the instance | `nesting` |
| `nested-replacements` | A nested instance receives its own static replacement | `nesting`, `replacement` |
| `nested-scope` | Parent and child resolve the same placeholder name independently | `nested-replacements`, `sibling-scope` |
| `forwarding` | One parent placeholder forwards supplied content into a child replacement | `nested-replacements` |
| `multi-level-forwarding` | Supplied content crosses two forwarding bridges | `forwarding` |
| `forwarded-defaults` | A parent's unmatched placeholder supplies default content to a child | `forwarding`, `placeholder-defaults` |
| `integration-nested` | Three levels combine repeated instances, reused names, declaration order, forwarding, and defaults | `declaration-order`, `instance-isolation`, `nested-scope`, `multi-level-forwarding`, `forwarded-defaults` |
| `integration-scopes` | Sibling and nested scopes combine supplied, forwarded, and default values | `nested-scope`, `instance-isolation`, `forwarded-defaults` |

For example, a failure in `replacement` blocks replacement-dependent features
and the integration examples. Attribute tests, placeholder-default tests, plain
nesting, and declaration-order tests can still run. A failure in
`placeholder-defaults` blocks `forwarded-defaults` and its integration dependents,
but supplied replacement and forwarding tests remain eligible.

## Writing DOM tests

`tests/fixture.ts` supplies the common HTML document shell. Each focused test
provides its own short markup. Playwright routing supplies only the document;
the browser fetches `dist/wic.min.js` from the test server and runs its deferred
automatic startup. DOM tests use the real browser and library without mocking
their implementation or calling internal expansion functions.

Use the [page-lifetime runtime contract](design/architecture.md#initialization-and-runtime-ownership)
for startup expectations. Existing selection lifecycle tests still call the
obsolete `WIC.initialize` API; see [known gaps](#known-gaps). Full-page examples
in `tests/fixtures/` run through `tests/integration.spec.ts` after their prerequisites pass.

- Put only the markup needed for the feature in its fixture. Plain nesting
  examples have no placeholders. Supplied-replacement examples provide every
  value so they do not also require fallback behavior.
- Use distinct placeholder names when testing forwarding itself. Reused names
  are exercised by scope tests and the integration examples.
- Use tag and structural selectors for non-attribute tests so they do not
  unnecessarily depend on instance ID or class preservation.
- Assert resulting HTML structure and content. Preservation and negative
  assertions must also confirm expansion occurred, so an untouched instance
  cannot produce a false pass.
- Add a prerequisite only when the fixture actually relies on that behavior.
  Avoid grouping unrelated features into one mandatory stage.

## Query parser tests

`tests/queries.spec.ts` imports parser functions directly and declares the
`queries` project tag. Its intended coverage is the
[query parsing contract](design/logic-configuration.md#query-parsing): accepted shapes, preservation
of references and labels, and recoverable syntax errors. Query evaluation and
label totals remain planned and are outside this project's coverage.

## Known gaps

Source inspection identifies an API mismatch in `tests/queries.spec.ts`: it
imports `parseQuery`, which `src/queries.ts` does not export, and calls
`parseQueryValue` without its required `elementName` and `path` arguments.
The test and parser APIs need alignment before the project can pass. Query
fixtures also need the current
[query keys](design/logic-configuration.md#logic-attributes).

Selection fixtures still use the earlier click opt-in attribute. Migrate them
to `selected` at the requested test-work stage, including coverage for its
[empty forms and label declarations](design/logic-configuration.md#label-declarations).

Several expectations in `tests/selection.spec.ts` describe superseded behavior:

- The `selection` project excludes ordinary and undeclared elements; the
  [click-selection contract](design/reactivity.md#click-selection) allows them
  when they carry `selected`.
- The `selection-nesting` project expects passive nested instances to prevent
  ancestor selection; clicks now use the nearest element with `selected`.
- The `selection-lifecycle` project calls `WIC.initialize` and expects runtime
  replacement and listener disposal. The
  [runtime contract](design/architecture.md#initialization-and-runtime-ownership)
  keeps one runtime active for the page's lifetime.

These tests need alignment with the approved design at the requested test-work
stage. The current implementation already matches the click and runtime
contracts; adding restart or disposal to satisfy old assertions would contradict
the design. Coverage for attribute changes and newly inserted clickable elements
is also missing. [Instance state reset](design/reactivity.md#instance-state-reset)
remains planned and has no test coverage yet.
