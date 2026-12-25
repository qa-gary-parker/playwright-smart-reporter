import { describe, it, expect } from 'vitest';
import { categorizeFailure, FailureClusterer, fingerprintFailure } from './failure-clusterer';
import type { TestResultData } from '../types';

// Playwright 1.66 error texts, without the code frames.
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
  ['other', 'Error: payment declined'],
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
