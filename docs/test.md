# WIC browser testing

WIC must work in Chrome 132 without experimental browser features. Use the
generated `dist/wic.min.js` to check the distributed library's classic-script
loading, and the Vite playground to check development loading. The runtime
requirements are defined in [behaviors.md](design/behaviors.md#runtime).

A portable Chrome for Testing browser is retained outside the repository for
these checks. Keeping it separate preserves the installed system browser and
allows later checks to use the same version.

## Run the loading checks

Install the declared dependencies with Bun, then run these commands from the
checkout:

```sh
bun run build
bun run tests/check-bundle.cjs
bun run tests/check-playground.cjs
```

Build again when source or build configuration changes. The checks use the
existing distribution and do not rebuild it themselves.

`check-bundle.cjs` serves a minimal ordinary HTML fixture with a classic script
tag. It verifies execution, browser errors, requests, and public globals. The
served bundle must match the artifact read at the start of that run, and the
artifact must remain unchanged during the check. There is no historical fixed
bundle hash to update after a new build.

`check-playground.cjs` starts Vite on `127.0.0.1:3000`, with automatic browser
opening disabled, and checks the existing page, stylesheet, source-module
execution, and errors. Port 3000 must be free and the local `playground/` files
must be present. Its content and style assertions describe the current foundation
exercise page; review them when intentionally changing that page.

Both commands resolve the checkout and dependencies from the script location.
They use the retained browser described below and require version
`132.0.6834.159`. On another machine, provide that browser's executable path:

```sh
WIC_CHROME_PATH=/path/to/chrome bun run tests/check-bundle.cjs
WIC_CHROME_PATH=/path/to/chrome bun run tests/check-playground.cjs
```

Each run creates its own directory under the operating system's temporary
directory. The printed JSON includes `outputDirectory`; that directory contains
`report.json`, a browser profile, and generated fixtures or a playground
screenshot. These artifacts remain available for inspection and can be deleted
afterward. The reusable scripts stay in `tests/`. A failed check or harness error
makes the command exit with a nonzero status.

## Local Chrome 132 setup

- Version: **132.0.6834.159**.
- Browser directory: `/home/cassio/coding/testing/chrome/chrome-linux64/`.
- Executable: `/home/cassio/coding/testing/chrome/chrome-linux64/chrome`.
- Source: [Google's Chrome for Testing Linux archive](https://storage.googleapis.com/chrome-for-testing-public/132.0.6834.159/linux64/chrome-linux64.zip).

Keep the complete browser directory: the executable needs the libraries,
resources, and other files beside it. This is a local setup on this machine;
other machines need their own Chrome 132 executable path.

Confirm the stored version with:

```sh
/home/cassio/coding/testing/chrome/chrome-linux64/chrome --version
```

## Point Playwright at the browser

Set `executablePath` on the launch used for Chrome 132 checks. For example, with
the installed Playwright 1.64.1:

```javascript
import { chromium } from 'playwright';

// Use the retained browser with its sandbox and no optional feature-enabling switches.
const browser = await chromium.launch({
	executablePath: process.env.WIC_CHROME_PATH || '/home/cassio/coding/testing/chrome/chrome-linux64/chrome',
	chromiumSandbox: true,
	ignoreDefaultArgs: [
		'--enable-features=CDPScreenshotNewSurface',
		'--enable-unsafe-swiftshader',
	],
});

try {
	// Check the actual version before exercising WIC in this browser.
	console.log(browser.version());
} finally {
	// Release the browser even if a check fails.
	await browser.close();
}
```

This example verifies browser launch only. A WIC check also needs its fixture or
Vite server and assertions. Inspect the actual browser version and launch flags
when running minimum-version checks. Playwright's default arguments can change
when it is upgraded, so review the exclusions above after an upgrade. Custom
browser versions may also require checking compatibility with Playwright itself.

The repository's `playwright.config.ts` currently selects default Chromium.
The two standalone checks above launch Chrome 132 explicitly and run separately
from that configuration. Feature-specific Playwright Test suites and automatic
browser provisioning remain later work.

## Verification recorded so far

On 2026-10-30, Chrome for Testing 132.0.6834.159 passed both focused loading checks:

- The generated bundle executed through a classic script tag in ordinary HTML,
  with no consumer JavaScript, dependency requests, runtime errors, or added
  public globals.
- The Vite playground loaded its HTML, stylesheet, source entry, and local
  dependencies. Styles were applied and the entry executed without browser or
  Vite errors. The page was also visually inspected.

Both preserved scripts in `tests/` were rerun with Bun from outside the checkout
using the persistent browser location, and both passed.

These checks cover the initial build and loading scaffold. Later runtime features
need their own checks as they are implemented. The browser and check sources are
stored persistently; generated run artifacts and detailed reports are temporary.
Task recovery evidence is recorded in
`agents/20261029-stage1-step1-567756.md` in the local checkout.
