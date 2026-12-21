# Running WIC tests

Tests cover source components, the script a designer receives, and loading WIC from source through Vite during development.
Use this guide to select and execute those checks. Product behavior is defined in [behaviors.md](design/behaviors.md#runtime); assertions live in the test files.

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

```sh
bun run build
bun test tests/*.test.ts
bun run tests/check-bundle.cjs
bun run tests/check-runtime.cjs
bun run tests/check-preparation.cjs
bun run tests/check-cloning.cjs
bun run tests/check-summary.cjs
bun run tests/check-copies.cjs
bun run tests/check-picker.cjs
bun run tests/check-shows.cjs
bun run tests/check-vitedev.cjs
```

`bun run build` checks TypeScript and regenerates `dist/wic.min.js`. Run it before checking the distribution whenever source or build configuration changes. The browser scripts do not rebuild the bundle.

Each root `*.test.ts` suite shares its basename with a `src/` module and exercises that module's exported functions. When a function calls another module, assert the caller's behavior and leave the dependency's detailed cases in its own suite. The standalone `check-*.cjs` browser scripts run separately and cover startup through the distributed script and the Vite development server.

When writing or updating tests, if you already know another test in a better-suited file covers the same behavior, remove any redundant case and improve the existing test in that file to preserve the intended coverage.

## Run source checks

Run `bun run test` to check TypeScript and run all source suites without building or launching Chrome.

To check individual source components, pass the suite paths to `bun test`.

```sh
bun run typecheck
bun test tests/readiness.test.ts tests/elements-initialization.test.ts
```

Change the file arguments to select other suites. Run typechecking as well because Bun transpiles TypeScript when executing tests. The source suites use controlled DOM and event inputs. Use the browser checks for native event timing, startup and representative interactions through the built script.

## Choose browser checks

| Command | Purpose |
| --- | --- |
| `bun run tests/check-bundle.cjs` | Verify classic-script startup without dependency requests, runtime errors or added globals. |
| `bun run tests/check-runtime.cjs` | Verify native initialization and rendering timing, one-time setup, representative browser clicks and reactive DOM publication, native random draws and reset using the built script. |
| `bun run tests/check-preparation.cjs` | Verify combined template expansion, scoped substitution, directive cleanup and diagnostic sources using the built script. |
| `bun run tests/check-cloning.cjs` | Verify clone creation, removal order, reset and placement checks using the built script. |
| `bun run tests/check-summary.cjs` | Verify mirror rendering, DOM synchronization, cycle exclusions, and clone and reset integration using the built script. |
| `bun run tests/check-copies.cjs` | Verify receiver-scoped copies, reusable definitions, list precedence, cycles and ordinary replacement markup through built-script startup. |
| `bun run tests/check-picker.cjs` | Verify picker selection, copied displays, source availability and independent cleanup using the built script. |
| `bun run tests/check-shows.cjs` | Verify paired values, CSS properties, playback for newly generated results from a `wic-roll`, silent returns to saved results, nested copies, hidden and detached assignments, interrupted playback, expression updates and initialization using the built script. |
| `bun run tests/check-vitedev.cjs` | Verify Vite serves the embedded page at `/` and loads `/src/index.ts` and its dependencies. Chrome checks that the inline CSS applies and WIC places a span containing `Expanded` inside the empty `my-choice` instance. |

Development loading can work while production bundling is broken. A correct final page can also hide initialization at the wrong time. These checks keep those questions separate.

The scripts configure their own Chrome launches and run independently of `playwright.config.ts`. No custom Playwright launch code is needed to execute them. Source component tests and browser checks provide different evidence; select the ones relevant to the change.

## Read results and diagnose failures

Bun prints suite results and assertion failures in the terminal. Most browser scripts print JSON with `passed`, `checks` and `outputDirectory`. Open `report.json` in that temporary directory for diagnostics and any generated HTML or screenshot. The picker check prints only `passed` and `browserVersion` on success and reports failures in the terminal. A nonzero exit status or `passed: false` means the check did not succeed.

Distinguish an assertion failure from a setup or harness failure. Restricted environments can block local listeners, Chrome launches or captured child-process output. Resolve the required execution permissions before interpreting a blocked run as evidence about WIC behavior.

Browser preparation runs before local servers start. Installer status goes to stderr; download/extraction failures appear as setup errors in the JSON report. If an interrupted install leaves an incomplete version directory, remove only
that directory identified by the installer error and rerun the browser command.
