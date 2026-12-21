# Running WIC tests

Tests cover source components, the script a designer receives, and loading WIC from source through Vite during development. Use this guide to select and execute those checks. Product behavior is defined in [behaviors.md](design/behaviors.md#runtime); assertions live in the test files.

Agents must use `bun run test:quiet` for verification. Run the entire suite when all checks are needed, or pass the relevant test file paths for focused verification. Its output is limited to failures and concise summaries to conserve the session's context window. Use the saved diagnostic reports when a failure requires more detail.

## Prerequisites

Run commands from the repository root. Use Bun 1.4.4 or newer, following the minimum version declared in `package.json`. If dependencies are not installed, run:

```sh
bun install
```

The browser scripts require Chrome for Testing **132.0.6834.159**. They launch that version explicitly because testing only a newer browser would not establish support for WIC's minimum browser version.

Each browser command automatically downloads the pinned browser into `tests/browsers/` when it is missing, then reuses that installation on later runs. This directory is ignored by Git. The first download requires internet access; `bun install` and the source-only tests do not download Chrome.

Provisioning uses [Chrome for Testing](https://github.com/GoogleChromeLabs/chrome-for-testing) through its browser installer. Chrome 132 builds are available for Linux x64, macOS Intel/Apple Silicon and Windows x86/x64. Unsupported platforms, including Linux ARM64, fail setup rather than selecting another browser version. Unpacking requires `unzip` on Linux/macOS or `tar.exe`/PowerShell on Windows. Chrome's OS runtime libraries must also be installed; the checks do not install system packages.

An existing complete Chrome installation can populate the same cache instead of downloading again. On Linux x64, its executable belongs at `tests/browsers/chrome/linux-132.0.6834.159/chrome-linux64/chrome`. Keep the complete `chrome-linux64` folder together when moving it.

To use an installation elsewhere and bypass automatic provisioning, set its executable path before running the browser commands:

```sh
export WIC_CHROME_PATH=/absolute/path/to/chrome
"$WIC_CHROME_PATH" --version
```

Every browser check verifies the actual launched version, including overrides. Unset `WIC_CHROME_PATH` to return to the project-local browser.

The [Vite integration check](../tests/check-vitedev.cjs) writes its embedded HTML and CSS to a temporary `index.html`. Vite serves that directory on an automatically assigned port on `127.0.0.1`. This check loads WIC from source and can run before building the distribution.

## Run the foundation checks

Run the complete test suite with:

```sh
bun run test:quiet
```

The command checks TypeScript, runs the source suites with `AGENT=1` and `--check`, builds the distribution, and runs the standalone browser checks. It prints failures and concise test summaries. Pass test file paths to limit the run to particular source suites or browser checks. The command builds the distribution only when a selected browser check requires it.

```sh
bun run test:quiet tests/readiness.test.ts tests/check-bundle.cjs
```

The quiet runner invokes `bun run build` automatically before running any browser check that uses the distribution. The build checks TypeScript and regenerates `dist/wic.min.js`. Standalone browser scripts rely on the current distribution when executed directly.

Each root `*.test.ts` suite shares its basename with a `src/` module and exercises that module's exported functions. When a function calls another module, assert the caller's behavior and leave the dependency's detailed cases in its own suite. The standalone `check-*.cjs` browser scripts run separately and cover startup through the distributed script and the Vite development server.

When writing or updating tests, if you already know another test in a better-suited file covers the same behavior, remove any redundant case and improve the existing test in that file to preserve the intended coverage.

## Run source checks

To run all source suites with typechecking, use:

```sh
bun run test:quiet tests/*.test.ts
```

To check individual source components, pass their suite paths to the same command.

```sh
bun run test:quiet tests/readiness.test.ts tests/elements-initialization.test.ts
```

The quiet runner checks TypeScript automatically. The source suites use controlled DOM and event inputs. Picker behavior is covered by `tests/picker.test.ts`. Use the browser checks for native event timing, startup and representative interactions through the built script.

## Choose browser checks

| Command | Purpose |
| --- | --- |
| `bun run test:quiet tests/check-bundle.cjs` | Verify classic-script startup without dependency requests, runtime errors or added globals. |
| `bun run test:quiet tests/check-runtime.cjs` | Verify native initialization and rendering timing, one-time setup, representative browser clicks and reactive DOM publication, native random draws and reset using the built script. |
| `bun run test:quiet tests/check-preparation.cjs` | Verify combined template expansion, scoped substitution, directive cleanup and diagnostic sources using the built script. |
| `bun run test:quiet tests/check-cloning.cjs` | Verify clone creation, removal order, reset and placement checks using the built script. |
| `bun run test:quiet tests/check-summary.cjs` | Verify mirror rendering, DOM synchronization, cycle exclusions, and clone and reset integration using the built script. |
| `bun run test:quiet tests/check-copies.cjs` | Verify receiver-scoped copies, reusable definitions, list precedence, cycles and ordinary replacement markup through built-script startup. |
| `bun run test:quiet tests/check-shows.cjs` | Verify paired values, CSS properties, playback for newly generated results from a `wic-roll`, silent returns to saved results, nested copies, hidden and detached assignments, interrupted playback, expression updates and initialization using the built script. |
| `bun run test:quiet tests/check-vitedev.cjs` | Verify Vite serves the embedded page at `/` and loads `/src/index.ts` and its dependencies. Chrome checks that the inline CSS applies and WIC places a span containing `Expanded` inside the empty `my-choice` instance. |

Development loading can work while production bundling is broken. A correct final page can also hide initialization at the wrong time. These checks keep those questions separate.

The scripts configure their own Chrome launches and run independently of `playwright.config.ts`. No custom Playwright launch code is needed to execute them. Source component tests and browser checks provide different evidence; select the ones relevant to the change.

## Read results and diagnose failures

The quiet runner sets `AGENT=1` for every child process. Bun prints assertion failures and summary statistics. The shared browser reporter prints failed check names, case names, available diagnostic values and the path to the saved complete `report.json`, which also identifies any generated HTML or screenshots. The quiet runner exits with a nonzero status if any stage fails.

Inspect the relevant parts of the saved report first when investigating a browser failure. If detailed terminal output is needed, `bun run test` runs the source suites with ordinary Bun output, and `bun run tests/check-preparation.cjs` (or another standalone browser script) prints its full JSON report. Run `bun run build` before executing a browser script directly if the distribution needs regeneration.

Distinguish an assertion failure from a setup or harness failure. Restricted environments can block local listeners, Chrome launches or captured child-process output. Resolve the required execution permissions before interpreting a blocked run as evidence about WIC behavior.

Browser preparation runs before local servers start. Installer status goes to stderr in ordinary runs. Download/extraction failures appear as setup errors in the JSON report. If an interrupted install leaves an incomplete version directory, remove only
that directory identified by the installer error and rerun the browser command.
