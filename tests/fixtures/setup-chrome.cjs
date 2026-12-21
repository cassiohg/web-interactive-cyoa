const { existsSync } = require('node:fs');
const { resolve } = require('node:path');

const CHROME_VERSION = '132.0.6834.159';

/**
 * Locates the pinned test browser, downloading it into this checkout when absent.
 * WIC_CHROME_PATH bypasses provisioning; each check still verifies the launched version.
 * @returns {Promise<string>} The configured or project-local Chrome executable path.
 */
async function ensureChrome() {
	// Preserve an explicitly supplied installation without downloading another browser.
	if (process.env.WIC_CHROME_PATH) return process.env.WIC_CHROME_PATH;

	// Chrome 132 has only x64 Linux builds; reject other hosts the installer maps to x64.
	const { Browser, BrowserPlatform, computeExecutablePath, detectBrowserPlatform, install }
		= await import('@puppeteer/browsers');
	const platform = detectBrowserPlatform();
	const supportedPlatforms = [
		BrowserPlatform.LINUX, BrowserPlatform.MAC, BrowserPlatform.MAC_ARM,
		BrowserPlatform.WIN32, BrowserPlatform.WIN64,
	];
	const unsupportedLinux = process.platform === 'linux' && process.arch !== 'x64';
	if (unsupportedLinux || !supportedPlatforms.includes(platform)) {
		throw new Error(`Chrome ${CHROME_VERSION} is not available for ${process.platform}/${process.arch}.`);
	}

	// Resolve from this file so moving the checkout or invoking directory does not change the cache.
	const options = {
		browser: Browser.CHROME, buildId: CHROME_VERSION, platform,
		cacheDir: resolve(__dirname, '..', 'browsers'),
	};
	const executablePath = computeExecutablePath(options);

	// A complete existing installation, including one moved here, can be reused without network access.
	if (existsSync(executablePath)) return executablePath;

	// Keep download status on stderr in ordinary runs so each check's stdout remains its JSON report.
	if (process.env.AGENT !== '1') console.error(`[WIC tests] Installing Chrome ${CHROME_VERSION} in ${options.cacheDir}`);
	const browser = await install(options);
	return browser.executablePath;
}

module.exports = { CHROME_VERSION, ensureChrome };
