# WIC test plan

The E2E suite tests the built browser library in Chromium. It runs small feature
tests before the more complex tests that depend on them. The dependency graph
is configured with Playwright projects in `playwright.config.ts`.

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

The table lists direct prerequisites; their own prerequisites also run first.
Project names are the names accepted by Playwright's `--project` option.

| Project | Focused behavior | Direct prerequisites |
| --- | --- | --- |
| `expansion` | Auto-start copies literal HTML into one instance | None |
| `attributes` | Five separate tests: defaults, overrides, class merging, excluded template ID, preserved instance ID | `expansion` |
| `selection` | Explicit instance opt-in, content clicks, and initial selection | `expansion` |
| `selection-nesting` | Nested instances own their clicks independently of ancestor selection | `selection`, `nesting` |
| `selection-lifecycle` | Reinitialization preserves content and selection while disposing old listeners | `selection` |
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

## Writing focused examples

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

`tests/fixture.ts` supplies the common HTML document shell for focused examples.
Each test provides its own short markup. Only the document response is supplied
by Playwright routing; the real browser fetches `dist/wic.min.js` from the test
server, parses the page, and runs WIC's deferred automatic startup. No DOM or WIC
implementation is mocked, and tests do not call internal expansion functions.

Selection lifecycle tests also call the public `WIC.initialize` API to verify
listener replacement and preservation of the existing DOM and selected state.

The original full-page examples remain in `tests/fixtures/` and run through
`tests/integration.spec.ts` after their prerequisites pass.

## Running tests

After `bun install`, install the test browser once with:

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
focuses a suite. Both still honor project dependencies unless `--no-deps` is
used.

The normal command rebuilds the library and manages the local test server.
Playwright reports failed tests and tests that did not run. TypeScript checks
include the tests and their configuration.
