const { join } = require('node:path');
const { isDeepStrictEqual } = require('node:util');

// Keep individual diagnostic values small. The complete values are available in report.json.
function format(value) {
	const text = typeof value === 'string' ? value : JSON.stringify(value) ?? String(value);
	return text.length > 1000 ? `${text.slice(0, 1000)}…` : text;
}

function collectDifferences(expected, actual, path = '', differences = []) {
	if (differences.length >= 10 || isDeepStrictEqual(expected, actual)) return differences;
	if (expected && actual && typeof expected === 'object' && typeof actual === 'object' &&
		Array.isArray(expected) === Array.isArray(actual)) {
		for (const key of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
			collectDifferences(expected[key], actual[key], path ? `${path}.${key}` : key, differences);
			if (differences.length >= 10) break;
		}
	} else {
		differences.push(`${path}: expected ${format(expected)}, received ${format(actual)}`);
	}
	return differences;
}

function printFailedChecks(report, prefix = '') {
	const checks = { ...report.checks, ...report.behaviorChecks };
	for (const [name, passed] of Object.entries(checks)) {
		if (passed) continue;
		console.error(`  ${prefix}${name}`);
		const failure = report.failures?.find(item => item.name === name);
		if (failure && Object.hasOwn(failure, 'expected')) console.error(`    Expected: ${format(failure.expected)}`);
		if (failure && Object.hasOwn(failure, 'actual')) console.error(`    Received: ${format(failure.actual)}`);
		if (name === 'preparedDom' && report.expected && report.observed) {
			for (const difference of collectDifferences(report.expected, report.observed)) console.error(`    ${difference}`);
		}
	}

	// These fields record unexpected harness, page, network or cleanup failures, rather than fixture diagnostics.
	for (const field of ['harnessError', 'error', 'errors', 'cleanupErrors', 'serverErrors', 'pageErrors',
		'failedRequests', 'externalRequests']) {
		const entries = Array.isArray(report[field]) ? report[field] : [report[field]];
		for (const entry of entries.filter(Boolean)) console.error(`  ${prefix}${field}: ${entry.stack ?? format(entry)}`);
	}
	if (report.filesUnchanged === false) console.error(`  ${prefix}filesUnchanged`);

	// Some fixtures intentionally produce browser diagnostics. Show console errors only if their checks failed.
	if (['noRuntimeErrors', 'noBrowserErrors', 'noRuntimeOrHarnessErrors'].some(name => checks[name] === false)) {
		for (const message of report.console ?? []) {
			if (message.type === 'error') console.error(`  ${prefix}console: ${format(message.text)}`);
		}
	}
	if (checks.noViteErrors === false) {
		for (const message of report.viteLogs ?? []) {
			if (message.level === 'error') console.error(`  ${prefix}Vite: ${format(message)}`);
		}
	}
	if ((checks.exactExpectedDiagnostics === false || checks.noUnexpectedLateDiagnostics === false) &&
		report.diagnostics && report.console) {
		const expectedCount = report.diagnostics.length;
		const actualCount = report.console.filter(message => ['error', 'warning'].includes(message.type)).length;
		if (expectedCount !== actualCount) {
			console.error(`  ${prefix}diagnostic count: expected ${expectedCount}, received ${actualCount}`);
		}
	}
	if (checks.exactExpectedDiagnostics === false) {
		for (const { expected, observed } of report.diagnostics ?? []) {
			if (Object.values(observed).includes(false)) {
				console.error(`  ${prefix}diagnostic: expected ${format(expected)}, received ${format(observed)}`);
			}
		}
	}
	if (checks.sourceAndOriginalPayloadSurviveEdits === false) {
		for (const [index, observed] of (report.afterSourceRemoval ?? []).entries()) {
			if (Object.values(observed).includes(false)) {
				const expected = report.diagnostics?.[index]?.expected;
				console.error(`  ${prefix}edited source: expected ${format(expected)}, received ${format(observed)}`);
			}
		}
	}
	if (checks.noUnexpectedErrors === false || checks.expectedDiagnostics === false) {
		console.error(`  ${prefix}diagnostics: ${format(report.diagnostics)}`);
	}
}

/**
 * Prints the complete report normally, or only failed checks and relevant details in agent mode.
 * @param {object} report The completed browser check report.
 */
function printBrowserReport(report) {
	if (process.env.AGENT !== '1') {
		console.log(JSON.stringify(report, null, 2));
		return;
	}
	if (report.passed) return;

	printFailedChecks(report);
	for (const item of report.cases ?? []) {
		if (!item.passed) printFailedChecks(item, `${item.name}: `);
	}
	if (report.outputDirectory) console.error(`  Full report: ${join(report.outputDirectory, 'report.json')}`);
}

module.exports = { printBrowserReport };
