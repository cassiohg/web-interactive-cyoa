# WIC testing guide

Syntax tests use Bun's native test runner and import source functions directly.
They use happy-dom only for HTML attributes, ancestor relationships, and ID
lookup; they require no browser, server, rendering, or Solid runtime.
Separate Playwright projects check the built library's DOM behavior in Chromium.

Syntax cases and their helpers live in `tests/syntax/`. E2E cases, their document
helper, the fixture server configuration, and HTML fixtures live in `tests/e2e/`.
`playwright.config.ts` discovers only E2E cases in that directory.

Public behavior and feature status are defined in the
[design specification](design.md). Working agreements, including when to run
verification, are in the [agent guide](../AGENTS.md#verification).

## Verification scope

- `bun run typecheck` checks library code, tests, and their configuration.
- `bun run build` checks TypeScript and builds the distributed library.
- `bun run test:syntax` runs the prerequisite-gated syntax stages described below.
- `bun run test:e2e` runs the configured Playwright projects. Its server setup
  rebuilds the bundle before serving the browser fixtures.
- Changed public DOM behavior outside automated coverage needs a manual browser
  check using `index.html` or an appropriate fixture. The exercise page provides
  representative designer markup and styling.

## Reporting failures and test changes

Apply these rules to syntax tests, E2E tests, and other verification runs:

- Report test failures encountered during verification, even if later fixed.
- Explain whether each failure required changing implementation, tests,
  or test setup.
- When changing an expected result, identify the design requirement
  that justifies the correction.
- Never weaken assertions, skip tests, or update snapshots merely to
  obtain a passing result.
- Report the final verification result separately.

## Running syntax tests

```sh
bun run test:syntax
```

Use this command for the full syntax hierarchy. `tests/run-syntax.ts` starts
each eligible file in a separate Bun process, isolating the page-lifetime
configuration caches. `tests/syntax-plan.ts` permits a stage only when **all**
of its prerequisites passed. Failure blocks direct and indirect dependents;
independent branches continue. Blocked stages are reported as blocked, never
passed, and the command exits unsuccessfully if any stage failed or was blocked.
The plan itself has tests for failure propagation and multiple prerequisites.

For diagnosis only, an individual file can be run directly with
`bun test ./tests/syntax/01-atoms.test.ts`. Direct file execution bypasses the
prerequisite plan; plain `bun test` is not the full-hierarchy command.

### Syntax test hierarchy

| Stage | Coverage | Prerequisites |
| --- | --- | --- |
| `plan` | Scheduling, blocked descendants, independent branches, all-prerequisite gating | None |
| `atoms` | Actions and negation; all inequalities; numeric and counter-reference operands; invalid atoms and comparisons | `plan` |
| `boolean` | All Boolean operators; ordered atomic operand pairs; empty groups; invalid operands; first-operand-only `not` | `atoms` |
| `depth-2` | Operator paths and mixed expression types with two nested Boolean arrays; recursive recovery | `boolean` |
| `depth-3` | The same combinations with three nested Boolean arrays | `depth-2` |
| `attributes` | JSON decoding of both data attributes; all current query keys; unknown fields; state target membership | `atoms` |
| `selected` | Absent and empty attributes; contributions; shared versus own declarations; recoverable invalid entries | `attributes` |
| `inheritance` | All query keys; negation; ancestor tags and IDs; source context; overrides; missing sources; independent copies | `selected`, `depth-3` |
| `configuration` | Counter dependency cycles and processing-order independence; reuse after attribute changes | `inheritance` |

The root Boolean array counts as nesting level one; actions and comparison
objects are leaves. Generated cases cover every operator path through three
levels with each atomic expression type, plus every ordered pair of action,
comparison, and nested-array operand types. Both atomic types also occur at
the ends of nested array paths. This bounds depth and representative width
without enumerating every possible value or arbitrarily wide expression tree.

Assertions check returned expressions and saved configurations, including
surviving siblings after invalid entries are skipped and omission of groups
that become empty. Inputs and expected surviving structures are specified
separately; tests do not reproduce the parser's filtering algorithm.
`console.error` is silenced and restored, with no assertions on messages or
call counts. Query evaluation, live counters, CSS, and click behavior are
outside this suite's scope.

`tests/syntax/helpers.ts` creates fresh HTML documents and explicit expanded
instance sets. Fixtures exercise the production parsing and inheritance
functions without mocking ancestor traversal or performing template expansion.

## Running E2E tests

After `bun install`, install the test browser once:

```sh
bun run --bun playwright install chromium
```

Run the complete E2E hierarchy:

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

## E2E execution and failure behavior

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

## E2E feature hierarchy

The table lists intended coverage and direct prerequisites; their own
prerequisites also run first. Project names are accepted by Playwright's
`--project` option. Known gaps are listed below.

| Project | Focused behavior | Direct prerequisites |
| --- | --- | --- |
| `expansion` | Auto-start copies literal HTML into one instance | None |
| `attributes` | Five separate tests: defaults, overrides, class merging, excluded template ID, preserved instance ID | `expansion` |
| `selection` | Selected attribute forms, ordinary and undeclared elements, descendant clicks, and initial class state; query/shared declarations do not opt in | `expansion` |
| `selection-attributes` | Selected attribute inherited from a template, with instance contribution overrides | `selection`, `attributes` |
| `selection-nesting` | Nearest opted-in instance handles clicks; passive nested instances allow ancestor selection | `selection`, `nesting` |
| `selection-lifecycle` | Attribute changes, later insertions, retained DOM and selection, page reload, late bundle loading, and no restart API | `selection` |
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

`tests/e2e/fixture.ts` supplies the common HTML document shell. Each focused test
provides its own short markup. Playwright routing supplies only the document;
the browser fetches `dist/wic.min.js` from the test server and runs its deferred
automatic startup. DOM tests use the real browser and library without mocking
their implementation or calling internal expansion functions. The helper's
`after-load` startup option loads the real bundle after page load to exercise
startup when the document is already ready.

Use the [page-lifetime runtime contract](design/architecture.md#initialization-and-runtime-ownership)
for startup expectations. Lifecycle tests exercise the existing runtime through
DOM changes and create a fresh document through browser reload. Full-page examples
in `tests/e2e/fixtures/` run through `tests/e2e/integration.spec.ts` after their prerequisites pass.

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

## Known gaps

Typechecking, the production build, the syntax hierarchy, and the E2E hierarchy
pass. E2E selection coverage follows the current
[click-selection contract](design/reactivity.md#click-selection) and
[page-lifetime runtime contract](design/architecture.md#initialization-and-runtime-ownership).

Counter evaluation, reactive state constraints, and
[instance state reset](design/reactivity.md#instance-state-reset) remain planned
and have no runtime test coverage. Automatic expansion of later insertions is
also planned; current tests verify that such elements retain their authored
content while the existing listener handles their clicks.
