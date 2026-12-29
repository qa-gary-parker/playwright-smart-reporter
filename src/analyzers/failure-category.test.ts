import { describe, it, expect } from 'vitest';
import { categorizeFailure, FailureClusterer, fingerprintFailure } from './failure-clusterer';
import type { TestResultData } from '../types';

// Playwright error texts (templates in playwright/lib: timeoutManager, toMatchSnapshot, matcherHint), without the code frames.
const CASES: Array<[string, string]> = [
  ['assertion', 'Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: 2\nReceived: 1'],
  ['assertion', 'Error: expect(locator).toHaveText(expected) failed\n\nLocator:  locator(\'h1\')\nExpected: "Bye"\nReceived: "Hi"\nTimeout:  500ms\n\nCall log:\n  - waiting for locator(\'h1\')'],
  ['assertion', 'Error: cart 1041 holds 3123 items\n\nExpected: 0\nReceived: 3123'],
  ['assertion', 'Error: expect(received).toContain(expected)\n\nExpected substring: "ok"\nReceived string:    "net::ERR_FAILED"'],
  ['locator', "Error: expect(locator).toBeVisible() failed\n\nLocator: getByTestId('nope')\nExpected: visible\nTimeout: 500ms\nError: element(s) not found"],
  ['locator', "Error: locator.click: Error: strict mode violation: getByRole('button') resolved to 2 elements:\n    1) <button>Pay</button>"],
  ['locator', "TimeoutError: locator.click: Timeout 500ms exceeded.\nCall log:\n  - waiting for getByTestId('nope')"],
  ['timeout', 'Test timeout of 4000ms exceeded.'],
  ['timeout', 'TimeoutError: page.waitForEvent: Timeout 300ms exceeded while waiting for event "popup"'],
  ['navigation', 'TimeoutError: page.waitForURL: Timeout 300ms exceeded.\n=========================== logs ===========================\nwaiting for navigation to "**/x" until "load"'],
  ['navigation', 'Error: page.goto: Protocol error (Page.navigate): Cannot navigate to invalid URL'],
  ['network', 'Error: page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:3000/'],
  ['network', 'Error: apiRequestContext.get: connect ECONNREFUSED 127.0.0.1:1'],
  ['network', 'TypeError: fetch failed'],
  ['snapshot', 'Error: expect(string).toMatchSnapshot(expected) failed'],
  ['snapshot', 'Error: expect(page).toHaveScreenshot(expected) failed\n\n  12 pixels are different.'],
  ['test-code', "TypeError: Cannot read properties of undefined (reading 'x')"],
  ['infrastructure', 'Error: page.click: Target page, context or browser has been closed'],
  ['infrastructure', "Error: browserType.launch: Executable doesn't exist at /ms-playwright/chrome"],
  ['timeout', '"beforeAll" hook timeout of 30000ms exceeded.'],
  ['timeout', '"afterAll" hook timeout of 30000ms exceeded.'],
  ['timeout', 'Fixture "db" timeout of 5000ms exceeded during setup.'],
  ['timeout', 'Tearing down "context" exceeded the test timeout of 30000ms.'],
  ['timeout', 'Worker teardown timeout of 30000ms exceeded.'],
  ['timeout', 'Worker teardown timeout of 30000ms exceeded while tearing down "db".'],
  ['timeout', '"skip" modifier timeout of 30000ms exceeded.'],
  ['assertion', 'Error: user is logged in\n\nexpect(received).toBeTruthy()\n\nReceived: false'],
  ['assertion', 'Error: token is cleared\n\nexpect(received).toBeNull()\n\nReceived: "abc"'],
  ['snapshot', 'Error: header matches\n\nexpect(page).toHaveScreenshot(expected) failed\n\n  12 pixels are different.'],
  ['snapshot', 'Error: totals match\n\nexpect(string).toMatchSnapshot(expected) failed'],
  ['snapshot', "Error: A snapshot doesn't exist at /repo/a.spec.ts-snapshots/a-linux.txt, writing actual."],
  ['snapshot', "Error: A snapshot doesn't exist at /repo/a.spec.ts-snapshots/home-linux.png."],
  ['snapshot', "Error: header matches\n\nA snapshot doesn't exist at /repo/a.spec.ts-snapshots/a-linux.png, writing actual."],
  ['snapshot', 'Error: Screenshot comparison failed:\n\n  Expected result should be different from the actual one.'],
  ['other', 'Error: the session timeout of 30ms is not configured'],
  ['other', 'Error: the fixture timeout setting is invalid'],
  ['other', 'Error: price comparison failed'],
  ['other', "Error: upload rejected: A snapshot doesn't exist at the server"],
  ['other', 'Error: retry later\n\nsee the expect(received).toBeTruthy() call'],
  ['other', 'Error: payment declined'],
  ['other', 'Error: Account has been closed'],
  ['infrastructure', 'Error: browserContext.newPage: Target page, context or browser has been closed'],
  ['infrastructure', 'Error: page.goto: Browser has been closed'],
  ['infrastructure', 'Error: page.click: Target closed'],
  ['infrastructure', 'Error: page.goto: Page closed'],
  ['infrastructure', 'Error: browser.newContext: Browser closed.\n==================== Browser output: ===================='],
  ['infrastructure', 'Error: page.goto: Protocol error (Page.navigate): Target closed.'],
  ['infrastructure', 'Error: frame.click: Frame was detached'],
  ['other', 'Error: Your session page has been closed'],
  ['other', 'Error: checkout: Page closed for maintenance'],
  ['assertion', 'AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:\n\n1 !== 2'],
  ['other', ''],
];

describe('categorizeFailure', () => {
  it.each(CASES)('%s: %s', (category, error) => {
    expect(categorizeFailure(error)).toBe(category);
  });

  it('reads through ANSI colour codes', () => {
    expect(categorizeFailure('Error: \u001b[2mexpect(\u001b[22mreceived\u001b[2m).\u001b[22mtoBe\u001b[2m(expected)\u001b[22m')).toBe('assertion');
  });
});

describe('cluster category', () => {
  const failed = { testId: 't', title: 't', file: 'a.spec.ts', status: 'timedOut', duration: 1, retry: 0, steps: [], history: [], error: 'Test timeout of 4000ms exceeded.' } as TestResultData;

  it('is set on the cluster and on each of its tests', () => {
    const clusterer = new FailureClusterer();
    const results = [{ ...failed }];
    const clusters = clusterer.clusterFailures(results);
    clusterer.assignClusters(results, clusters);
    expect(clusters.map((c) => c.category)).toEqual(['timeout']);
    expect(results[0].failureCluster?.category).toBe('timeout');
  });

  it('stays out of the cluster id, which history stores', () => {
    expect(fingerprintFailure(failed).id).toBe('af0752d32af58583');
  });
});
