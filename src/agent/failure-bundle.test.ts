import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exportJsonData } from '../generators/json-exporter';
import type { ReportData } from '../report-data/schema';
import type { TestResultData } from '../types';
import {
  isFailure as isFailing,
  assertFailureBundle,
  buildFailureBundle,
  formatFailureText,
  loadFailureBundle,
  parseError,
  writeFailureBundle,
  type AgentFailure,
  type AgentFlakyTest,
  type FailureBundle,
} from './failure-bundle';

const FIXTURE_PATH = path.join(__dirname, '__fixtures__', 'report-data.json');
const loadFixture = (): ReportData => JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'));
const OPTS = { rootDir: '/repo', env: {} };

const LOGIN_POST: AgentFailure['trace']['network'][number] = {
  method: 'POST',
  url: 'https://app.example.test/api/session',
  status: 500,
  statusText: 'Internal Server Error',
  duration: 400,
  timestamp: '2026-10-08T11:59:00.400Z',
  contentType: 'application/json',
  requestHeaders: { Authorization: '[REDACTED]', 'Content-Type': 'application/json' },
  responseHeaders: { 'Set-Cookie': '[REDACTED]', 'Content-Type': 'application/json' },
};

const LOGIN_FAILURE: AgentFailure = {
  id: '[chromium] tests/auth/login.spec.ts::shows the dashboard after login',
  title: 'shows the dashboard after login',
  titlePath: ['Auth', 'Login', 'shows the dashboard after login'],
  file: 'tests/auth/login.spec.ts',
  line: 10,
  column: 5,
  project: 'chromium',
  browser: 'chromium',
  status: 'failed',
  tags: ['@smoke'],
  source: { relative: 'tests/auth/login.spec.ts', absolute: '/repo/tests/auth/login.spec.ts' },
  error: {
    message:
      "Error: expect(locator).toBeVisible() failed\n\nLocator: getByRole('heading', { name: 'Dashboard' })\nExpected: visible\nTimeout: 5000ms\nError: element(s) not found",
    location: { relative: 'tests/auth/login.spec.ts', absolute: '/repo/tests/auth/login.spec.ts', line: 14, column: 61 },
    stack: ['at /ci/workspace/tests/auth/login.spec.ts:14:61'],
  },
  codeFrame:
    "  12 |   await page.getByLabel('Password').fill(process.env.PASSWORD!);\n  13 |   await page.getByRole('button', { name: 'Sign in' }).click();\n> 14 |   await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();\n     |                                                             ^\n  15 | });",
  callLog: ['- Expect "toBeVisible" with timeout 5000ms', "- waiting for getByRole('heading', { name: 'Dashboard' })"],
  failingStep: { title: 'Expect "toBeVisible"', category: 'expect', start: 1100, end: 6150 },
  attempts: [
    { retry: 0, status: 'failed', duration: 6100, error: 'Error: expect(locator).toBeVisible() failed' },
    { retry: 1, status: 'failed', duration: 6200, error: 'Error: expect(locator).toBeVisible() failed' },
  ],
  network: { totalRequests: 2, failed: [LOGIN_POST] },
  console: [{ at: 1105, level: 'error', text: 'Failed to load resource: the server responded with a status of 500 ()' }],
  anomaly: { kind: 'network-error', at: 700, summary: 'POST /api/session returned 500', ref: { lane: 'network', index: 1 } },
  history: {
    runs: 3,
    passed: 1,
    failed: 1,
    skipped: 1,
    recent: ['passed', 'failed', 'skipped'],
    signals: ['new-failure'],
    flakinessScore: 0.33,
    stabilityGrade: 'C',
    averageDuration: 5200,
  },
  trace: {
    steps: [
      { title: 'Navigate to "/login"', category: 'pw:api', duration: 300, start: 0, end: 300 },
      { title: 'Sign in', category: 'test.step', duration: 5900, start: 300, end: 6200, failed: true },
      { title: 'Expect "toBeVisible"', category: 'expect', duration: 5050, start: 1100, end: 6150, failed: true },
    ],
    network: [
      {
        method: 'GET',
        url: 'https://app.example.test/login',
        status: 200,
        statusText: 'OK',
        duration: 120,
        timestamp: '2026-10-08T11:59:00.100Z',
        contentType: 'text/html',
      },
      LOGIN_POST,
    ],
    console: [
      { at: 50, level: 'log', text: 'app booted' },
      { at: 1105, level: 'error', text: 'Failed to load resource: the server responded with a status of 500 ()' },
    ],
  },
};

const EXPORT_ERROR = {
  message: 'Error: locator.click: Test timeout of 30000ms exceeded.',
  location: { relative: 'tests/pages/export-page.ts', absolute: '/repo/tests/pages/export-page.ts', line: 22, column: 15 },
  stack: [
    'at Locator.click (/repo/node_modules/playwright-core/lib/client/locator.js:107:12)',
    'at ExportPage.download (/repo/tests/pages/export-page.ts:22:15)',
    'at /repo/tests/export.spec.ts:8:3',
  ],
};

const EXPORT_FAILURE: AgentFailure = {
  id: 'tests/export.spec.ts::exports a CSV',
  title: 'exports a CSV',
  titlePath: ['exports a CSV'],
  file: 'tests/export.spec.ts',
  line: 6,
  column: 1,
  status: 'timedOut',
  source: { relative: 'tests/export.spec.ts', absolute: '/repo/tests/export.spec.ts' },
  error: EXPORT_ERROR,
  callLog: ["- waiting for locator('#export')"],
  attempts: [{ retry: 0, status: 'timedOut', duration: 30000, error: 'Error: locator.click: Test timeout of 30000ms exceeded.' }],
  history: { runs: 0, passed: 0, failed: 0, skipped: 0, recent: [], signals: [] },
  trace: { steps: [{ title: "Click locator('#export')", category: 'pw:api', duration: 30000 }], network: [], console: [] },
};

const FLAKY_ID = 'tests/home.spec.ts::flaky search';
const RENDERS_ID = 'tests/home.spec.ts::renders';
const NO_HISTORY = { runs: 0, passed: 0, failed: 0, skipped: 0, recent: [] };
const SUMMARY = { total: 5, passed: 3, failed: 2, skipped: 0, flaky: 1, passRate: 60, duration: 42000 };
const FLAKY_SEARCH: AgentFlakyTest = {
  id: FLAKY_ID,
  title: 'flaky search',
  location: 'tests/home.spec.ts',
  attempts: [{ retry: 1, status: 'passed', duration: 1500, error: 'Error: first attempt failed' }],
  history: { ...NO_HISTORY, signals: ['flaky'] },
};
const CLUSTER = {
  id: 'c-1a2b',
  errorType: 'toBeVisible failed',
  testIds: [LOGIN_FAILURE.id],
  tracking: { status: 'recurring' as const, runs: 3, since: '2026-10-06T12:00:00.000Z', trend: [0, 1, 1, 1] },
};
const GATES = { passed: false, rules: [{ rule: 'maxFailures', passed: false, actual: '2', threshold: '0' }] };
const BASELINE_RUN = { runId: 'run-base', timestamp: '2026-10-07T12:00:00.000Z', total: 5, passed: 5, failed: 0, skipped: 0, flaky: 0, slow: 0, duration: 40000, passRate: 100 };

// The fixture plus what a run with history, clustering and gates adds.
const loadRunFixture = (): ReportData => {
  const data = loadFixture();
  const flaky = data.tests.find((t) => t.testId === FLAKY_ID)!;
  flaky.line = 9;
  flaky.project = 'chromium';
  flaky.attempts = [
    { retry: 0, status: 'failed', duration: 6000, error: 'Error: first attempt failed\n    at /ci/workspace/tests/home.spec.ts:9:3', steps: [] },
    { retry: 1, status: 'passed', duration: 1500, steps: [] },
  ];
  flaky.history = [
    { passed: true, duration: 1400, timestamp: '2026-10-06T12:00:00.000Z' },
    { passed: false, duration: 6000, timestamp: '2026-10-07T12:00:00.000Z' },
  ];
  flaky.flakinessScore = 0.5;
  data.clusters = [CLUSTER];
  data.gates = GATES;
  data.comparison = {
    baselineRun: { ...BASELINE_RUN },
    currentRun: { ...BASELINE_RUN, runId: 'run-fixture', timestamp: '2026-10-08T12:00:00.000Z', passed: 3, failed: 2, flaky: 1, passRate: 60 },
    changes: { newFailures: [LOGIN_FAILURE.id], fixedTests: [RENDERS_ID], newTests: [], regressions: [], improvements: [], notInBaseline: [], newFlaky: [] },
  };
  return data;
};

describe('buildFailureBundle', () => {
  it('builds a versioned bundle of exactly the unexpected failures, without bodies or the AI prompt', () => {
    expect(buildFailureBundle(loadFixture(), OPTS)).toStrictEqual({
      format: 'playwright-smart-reporter/failures',
      schemaVersion: 1,
      run: {
        runId: 'run-fixture',
        generatedAt: '2026-10-08T12:00:00.000Z',
        reporterVersion: '3.0.0',
        projectName: 'web',
        ci: { provider: 'github', branch: 'main', commit: 'abc1234', buildId: '42' },
        total: 5,
        failed: 2,
      },
      failures: [LOGIN_FAILURE, EXPORT_FAILURE],
      summary: SUMMARY,
      clusters: [],
      flaky: [FLAKY_SEARCH],
    });
  });

  it('adds the run summary with the gate result and the baseline changes, the clusters, and the tests that passed on a retry', () => {
    const bundle = buildFailureBundle(loadRunFixture(), OPTS);
    expect(bundle.summary).toStrictEqual({
      ...SUMMARY,
      gate: GATES,
      baseline: { runId: 'run-base', timestamp: '2026-10-07T12:00:00.000Z', newFailures: [LOGIN_FAILURE.id], fixedTests: [RENDERS_ID] },
    });
    expect(bundle.clusters).toStrictEqual([{ id: 'c-1a2b', label: 'toBeVisible failed', testIds: [LOGIN_FAILURE.id], tracking: CLUSTER.tracking }]);
    expect(bundle.flaky).toStrictEqual([
      {
        id: FLAKY_ID,
        title: 'flaky search',
        location: 'tests/home.spec.ts:9',
        project: 'chromium',
        attempts: [
          { retry: 0, status: 'failed', duration: 6000, error: 'Error: first attempt failed' },
          { retry: 1, status: 'passed', duration: 1500 },
        ],
        divergence: 'Attempt 1 failed after 6.0s; attempt 2 passed in 1.5s',
        history: { runs: 2, passed: 1, failed: 1, skipped: 0, recent: ['passed', 'failed'], signals: ['flaky'], flakinessScore: 0.5 },
      },
    ]);
    expect(bundle.failures.map((f) => f.id)).toEqual([LOGIN_FAILURE.id, EXPORT_FAILURE.id]);
  });

  it('leaves out the summary and the clusters when the source has none', () => {
    const { meta, tests } = loadFixture();
    const bundle = buildFailureBundle({ meta, tests }, OPTS);
    expect(Object.keys(bundle)).toEqual(['format', 'schemaVersion', 'run', 'failures', 'flaky']);
    expect(bundle.flaky).toStrictEqual([FLAKY_SEARCH]);
  });

  it('keeps the ids in the summary, the clusters and the flaky tests exact, and redacts their text', () => {
    const data = loadRunFixture();
    const secret = 'checkout-token-1';
    const id = `tests/${secret}.spec.ts::pays`;
    const flaky = data.tests.find((t) => t.testId === FLAKY_ID)!;
    Object.assign(flaky, { testId: id, file: `tests/${secret}.spec.ts`, title: `pays with ${secret}` });
    flaky.attempts![0].error = `Error: card ${secret} declined`;
    data.clusters = [{ ...CLUSTER, id: secret, errorType: `Error: card ${secret} declined`, testIds: [id] }];
    data.gates = { passed: false, rules: [{ rule: 'maxFailures', passed: false, actual: `2 (${secret})`, threshold: '0' }] };
    data.comparison!.baselineRun.runId = secret;
    data.comparison!.changes.newFailures = [id];
    data.comparison!.changes.fixedTests = [id];

    const bundle = buildFailureBundle(data, { rootDir: '/repo', env: { API_TOKEN: secret } });
    expect(bundle.summary!.baseline).toStrictEqual({ runId: secret, timestamp: '2026-10-07T12:00:00.000Z', newFailures: [id], fixedTests: [id] });
    expect(bundle.summary!.gate!.rules[0].actual).toBe('2 ([REDACTED])');
    expect(bundle.clusters).toStrictEqual([{ id: secret, label: 'Error: card [REDACTED] declined', testIds: [id], tracking: CLUSTER.tracking }]);
    expect(bundle.flaky![0]).toMatchObject({ id, title: 'pays with [REDACTED]', location: `tests/${secret}.spec.ts:9` });
    expect(bundle.flaky![0].attempts[0].error).toBe('Error: card [REDACTED] declined');
  });

  it('gives each cluster its category and its known-failure entry', () => {
    const data = loadRunFixture();
    const known = { ticket: 'QA-7', reason: 'payments sandbox is down', expiresAt: '2999-01-01' };
    data.clusters = [{ ...CLUSTER, category: 'locator', known }];
    expect(buildFailureBundle(data, OPTS).clusters).toStrictEqual([
      { id: 'c-1a2b', label: 'toBeVisible failed', category: 'locator', testIds: [LOGIN_FAILURE.id], tracking: CLUSTER.tracking, known },
    ]);
  });

  it('lists the image snapshots of a failure by name with the images that exist, without the image data', () => {
    const data = loadFixture();
    const failed = data.tests.find((t) => t.testId === EXPORT_FAILURE.id)!;
    failed.attachments = { screenshots: [], snapshots: [{ name: 'export.png', expected: 'data:image/png;base64,AAAA', actual: 'export-actual.png' }], videos: [], traces: [], custom: [] };

    const bundle = buildFailureBundle(data, OPTS);

    expect(bundle.failures.map((f) => f.snapshots)).toEqual([undefined, [{ name: 'export.png', images: ['expected', 'actual'] }]]);
    expect(JSON.stringify(bundle)).not.toMatch(/base64|export-actual/);
  });

  it('keeps test ids, files and source paths exact, so a failure can be fetched by its id', () => {
    const data = loadFixture();
    const base = data.tests.find((t) => isFailing(t))!;
    data.tests = ['login', 'logout'].map((title) => ({
      ...base,
      testId: `[chromium] tests/password-reset.spec.ts::${title}`,
      title,
      file: 'tests/password-reset.spec.ts',
    }));
    const bundle = buildFailureBundle(data, { rootDir: '/repo', env: { API_TOKEN: 'super-secret-env-value-123' } });
    expect(bundle.failures.map((f) => [f.id, f.file, f.source.relative])).toEqual([
      ['[chromium] tests/password-reset.spec.ts::login', 'tests/password-reset.spec.ts', 'tests/password-reset.spec.ts'],
      ['[chromium] tests/password-reset.spec.ts::logout', 'tests/password-reset.spec.ts', 'tests/password-reset.spec.ts'],
    ]);
  });

  it('adds a one-line summary of where the attempts failed, and prints it under the attempts', () => {
    const data = loadFixture();
    const steps = [
      { title: 'Sign in', duration: 5900, category: 'test.step', failed: true },
      { title: 'Expect "toBeVisible"', duration: 5050, category: 'expect', failed: true, parent: 0, depth: 1 },
    ];
    for (const a of data.tests[0].attempts!) a.steps = steps;

    const [f] = buildFailureBundle(data, OPTS).failures;

    expect(f.divergence).toBe(`Every attempt failed at step 'Sign in › Expect "toBeVisible"'`);
    expect(formatFailureText(f)).toContain(`  Attempts: failed in 6100ms, failed in 6200ms\n    Every attempt failed at step 'Sign in › Expect "toBeVisible"'\n`);
  });

  it('for test.fail(), does not take an attempt that passed as the one that went right', () => {
    const data = loadFixture();
    const t = data.tests[0];
    t.expectedStatus = 'failed';
    t.attempts = [
      { retry: 0, status: 'timedOut', duration: 30000, steps: [{ title: 'Sign in', duration: 5900, category: 'test.step', failed: true }] },
      { retry: 1, status: 'passed', duration: 6200, steps: [] },
    ];

    const [f] = buildFailureBundle(data, OPTS).failures;

    expect(f.divergence).toBe("Attempt 1 timed out at step 'Sign in' after 5.9s; attempt 2 passed after 6.2s");
  });

  it('redacts secrets seeded into every text field the bundle copies', () => {
    const t = (...parts: string[]) => parts.join('');
    const secrets = {
      title: t('ghp', '_', 'aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789'),
      error: t('sk-', 'ant-', 'api03-', 'A'.repeat(24)),
      env: 'env-only-secret-value-42',
      snippet: t('AKIA', 'IOSFODNN7EXAMPLE'),
      attempt: t('xox', 'b-', '1234567890-abcdefghij'),
      url: 'tok-in-url-123',
      header: 'opaque-api-key-value',
      jwt: t('eyJhbGciOiJIUzI1NiJ9', '.', 'eyJzdWIiOiIxIn0', '.', 'c2lnbmF0dXJl'),
      console: t('github', '_pat_', '11ABCDEFG0123456789_abcdefghijklmnop'),
      anomaly: 'anomaly-password-value',
      step: t('sk-', 'proj-', 'B'.repeat(24)),
      branch: 'branch-password-value',
    };
    const data = loadFixture();
    const test = data.tests[0] as ReportData['tests'][number] & { timeline: { lanes: { console: Array<{ text: string }>; steps: Array<{ title: string }> }; firstAnomaly: { summary: string } } };
    test.title = `login as ${secrets.title}`;
    test.suites = ['Auth', `token=${secrets.title}`];
    test.error = `Error: key ${secrets.error} rejected (env ${secrets.env})\n\n    at /repo/tests/auth/login.spec.ts:14:61`;
    test.errorSnippet = `> 14 |   const key = '${secrets.snippet}';`;
    test.attempts![0].error = `Error: slack ${secrets.attempt}`;
    const post = test.networkLogs!.entries[1];
    post.url = `https://app.example.test/api/session?access_token=${secrets.url}`;
    post.requestHeaders = { 'X-Api-Key': secrets.header, 'X-Debug': secrets.jwt };
    test.timeline.lanes.console[1].text = `leaked ${secrets.console}`;
    test.timeline.lanes.steps[1].title = `Sign in with ${secrets.step}`;
    test.timeline.firstAnomaly.summary = `POST failed: password=${secrets.anomaly}`;
    data.meta.ci!.branch = `password=${secrets.branch}`;

    const bundle = buildFailureBundle(data, { rootDir: '/repo', env: { MY_SERVICE_TOKEN: secrets.env } });
    const serialized = JSON.stringify(bundle);
    for (const [field, secret] of Object.entries(secrets)) {
      expect(serialized.includes(secret), `${field} secret leaked`).toBe(false);
    }

    const f = bundle.failures[0];
    expect(f.title).toBe('login as [REDACTED]');
    expect(f.titlePath).toEqual(['Auth', 'token=[REDACTED]', 'login as [REDACTED]']);
    expect(f.error.message).toBe('Error: key [REDACTED] rejected (env [REDACTED])');
    expect(f.codeFrame).toBe("> 14 |   const key = '[REDACTED]';");
    expect(f.attempts[0].error).toBe('Error: slack [REDACTED]');
    expect(f.network!.failed[0]).toStrictEqual({
      ...LOGIN_POST,
      url: 'https://app.example.test/api/session?access_token=[REDACTED]',
      requestHeaders: { 'X-Api-Key': '[REDACTED]', 'X-Debug': '[REDACTED]' },
    });
    expect(f.trace.console[1].text).toBe('leaked [REDACTED]');
    expect(f.trace.steps[1].title).toBe('Sign in with [REDACTED]');
    expect(f.anomaly!.summary).toBe('POST failed: password=[REDACTED]');
    expect(bundle.run.ci!.branch).toBe('password=[REDACTED]');
  });
});

describe('parseError', () => {
  it('returns the whole text as the message when there is no call log or stack', () => {
    expect(parseError('Test timeout of 30000ms exceeded.')).toStrictEqual({
      message: 'Test timeout of 30000ms exceeded.',
      callLog: [],
      stack: [],
      frame: undefined,
    });
  });
});

describe('assertFailureBundle', () => {
  const valid = (): FailureBundle => JSON.parse(JSON.stringify(buildFailureBundle(loadFixture(), OPTS)));

  it('accepts a serialized bundle', () => {
    const bundle = valid();
    expect(assertFailureBundle(bundle)).toBe(bundle);
  });

  it('accepts a bundle written by 4.1, which has no summary, clusters or flaky tests', () => {
    const { summary: _summary, clusters: _clusters, flaky: _flaky, ...old } = valid();
    expect(assertFailureBundle(old)).toBe(old);
  });

  it('rejects a summary, clusters or flaky tests of the wrong type', () => {
    for (const field of ['summary', 'clusters', 'flaky']) {
      expect(() => assertFailureBundle({ ...valid(), [field]: 'none' }), field).toThrow(`Invalid failure bundle: ${field} has the wrong type`);
    }
    expect(() => assertFailureBundle({ ...valid(), summary: [] })).toThrow('Invalid failure bundle: summary has the wrong type');
  });

  it('rejects other formats, other schema versions, and failures missing required fields', () => {
    expect(() => assertFailureBundle({ ...valid(), format: 'ctrf' })).toThrow(
      'Not a failure bundle: format must be "playwright-smart-reporter/failures"',
    );
    expect(() => assertFailureBundle({ ...valid(), schemaVersion: 2 })).toThrow(
      'Unsupported failure bundle schemaVersion 2 (expected 1)',
    );
    const missingId = valid() as unknown as { failures: Array<Record<string, unknown>> };
    delete missingId.failures[1].id;
    expect(() => assertFailureBundle(missingId)).toThrow('Invalid failure bundle: failures[1] is missing required fields');
  });
});

describe('loadFailureBundle and writeFailureBundle', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'failure-bundle-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('writes <outputBasename>-failures.json and reads it back unchanged', () => {
    const written = writeFailureBundle(loadFixture(), { ...OPTS, outputDir: dir });
    expect(written).toBe(path.join(dir, 'smart-report-failures.json'));
    expect(loadFailureBundle(written, { rootDir: '/elsewhere' }).failures).toStrictEqual([LOGIN_FAILURE, EXPORT_FAILURE]);
  });

  it('builds the bundle from report data JSON and from the external <name>-data.js script', () => {
    const jsFile = path.join(dir, 'smart-report-data.js');
    fs.writeFileSync(jsFile, `window.__SMART_DATA__=${fs.readFileSync(FIXTURE_PATH, 'utf8')};\n`);
    expect(loadFailureBundle(FIXTURE_PATH, OPTS).failures).toStrictEqual([LOGIN_FAILURE, EXPORT_FAILURE]);
    expect(loadFailureBundle(jsFile, OPTS).failures).toStrictEqual([LOGIN_FAILURE, EXPORT_FAILURE]);
  });

  it('builds the bundle from report data written by 3.x, which has schemaVersion 3', () => {
    const v3File = path.join(dir, 'smart-report-data.json');
    fs.writeFileSync(v3File, JSON.stringify({ ...loadFixture(), schemaVersion: 3 }));
    expect(loadFailureBundle(v3File, OPTS).failures).toStrictEqual([LOGIN_FAILURE, EXPORT_FAILURE]);
  });

  it('builds the bundle from the exportJson output, which carries lines but no steps or history', () => {
    const jsonFile = exportJsonData(loadFixture().tests as TestResultData[], { runs: [], tests: {} }, 0, {}, undefined, undefined, dir);
    const bundle = loadFailureBundle(jsonFile, OPTS);
    expect(bundle.failures.map((f) => f.id)).toEqual([LOGIN_FAILURE.id, EXPORT_FAILURE.id]);
    expect(bundle.failures[1]).toStrictEqual({
      id: 'tests/export.spec.ts::exports a CSV',
      title: 'exports a CSV',
      titlePath: ['exports a CSV'],
      file: 'tests/export.spec.ts',
      line: 6,
      column: 1,
      status: 'timedOut',
      source: { relative: 'tests/export.spec.ts', absolute: '/repo/tests/export.spec.ts' },
      error: EXPORT_ERROR,
      callLog: ["- waiting for locator('#export')"],
      attempts: [{ retry: 0, status: 'timedOut', duration: 30000, error: 'Error: locator.click: Test timeout of 30000ms exceeded.' }],
      history: { runs: 0, passed: 0, failed: 0, skipped: 0, recent: [], signals: [] },
      trace: { steps: [], network: [], console: [] },
    });
  });

  it('builds the summary, the clusters and the flaky tests from the exportJson output, without history', () => {
    const data = loadRunFixture();
    const tests = data.tests as TestResultData[];
    const byId = (id: string) => tests.find((t) => t.testId === id)!;
    const comparison = {
      baselineRun: BASELINE_RUN,
      currentRun: BASELINE_RUN,
      changes: { newFailures: [byId(LOGIN_FAILURE.id)], fixedTests: [byId(RENDERS_ID)], newTests: [], regressions: [], improvements: [], notInBaseline: [], newFlaky: [] },
    };
    const clusters = [{ id: CLUSTER.id, errorType: CLUSTER.errorType, count: 1, tests: [byId(LOGIN_FAILURE.id)], tracking: CLUSTER.tracking }];
    const jsonFile = exportJsonData(tests, { runs: [], tests: {} }, Date.now(), {}, comparison, clusters, dir, undefined, GATES);
    const bundle = loadFailureBundle(jsonFile, OPTS);
    const { duration, ...summary } = bundle.summary!;
    expect(duration).toBeGreaterThanOrEqual(0);
    expect(summary).toStrictEqual({
      total: 5,
      passed: 3,
      failed: 2,
      skipped: 0,
      flaky: 1,
      passRate: 60,
      gate: GATES,
      baseline: { runId: 'run-base', timestamp: '2026-10-07T12:00:00.000Z', newFailures: [LOGIN_FAILURE.id], fixedTests: [RENDERS_ID] },
    });
    expect(bundle.clusters).toStrictEqual([{ id: 'c-1a2b', label: 'toBeVisible failed', testIds: [LOGIN_FAILURE.id], tracking: CLUSTER.tracking }]);
    expect(bundle.flaky).toStrictEqual([
      {
        id: FLAKY_ID,
        title: 'flaky search',
        location: 'tests/home.spec.ts:9',
        project: 'chromium',
        attempts: [{ retry: 1, status: 'passed', duration: 1500, error: 'Error: first attempt failed' }],
        history: { ...NO_HISTORY, signals: [], flakinessScore: 0.5 },
      },
    ]);
  });

  it('gives an empty cluster list for an exportJson output that has no clusters', () => {
    const jsonFile = exportJsonData(loadFixture().tests as TestResultData[], { runs: [], tests: {} }, 0, {}, undefined, undefined, dir);
    expect(loadFailureBundle(jsonFile, OPTS).clusters).toStrictEqual([]);
  });

  it('rejects JSON that is none of the supported inputs', () => {
    const other = path.join(dir, 'other.json');
    fs.writeFileSync(other, '{"hello":"world"}');
    expect(() => loadFailureBundle(other, OPTS)).toThrow(`${other} is not a failure bundle, report data, or JSON export`);
  });
});

describe('formatFailureText', () => {
  it('prints the error, code frame, failing step, call log, anomaly, failed requests, console, attempts and history', () => {
    expect(formatFailureText(LOGIN_FAILURE)).toBe(
      [
        '[chromium] tests/auth/login.spec.ts::shows the dashboard after login',
        '  tests/auth/login.spec.ts:10 · chromium · failed',
        '  Error: expect(locator).toBeVisible() failed',
        '',
        "  Locator: getByRole('heading', { name: 'Dashboard' })",
        '  Expected: visible',
        '  Timeout: 5000ms',
        '  Error: element(s) not found',
        '  at tests/auth/login.spec.ts:14:61',
        "    12 |   await page.getByLabel('Password').fill(process.env.PASSWORD!);",
        "    13 |   await page.getByRole('button', { name: 'Sign in' }).click();",
        "  > 14 |   await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();",
        '       |                                                             ^',
        '    15 | });',
        '  Failing step: Expect "toBeVisible" at 1100ms for 5050ms',
        '  Call log:',
        '    - Expect "toBeVisible" with timeout 5000ms',
        "    - waiting for getByRole('heading', { name: 'Dashboard' })",
        '  Possible first anomaly: POST /api/session returned 500 at 700ms',
        '  Failed requests (1 of 2):',
        '    POST https://app.example.test/api/session 500 Internal Server Error',
        '  Console:',
        '    error at 1105ms: Failed to load resource: the server responded with a status of 500 ()',
        '  Attempts: failed in 6100ms, failed in 6200ms',
        '  History (last 3 runs): passed, failed, skipped · signals: new-failure',
      ].join('\n'),
    );
  });

  it('prints the image snapshots with the images that exist', () => {
    const text = formatFailureText({ ...EXPORT_FAILURE, snapshots: [{ name: 'export.png', images: ['expected', 'actual', 'diff'] }, { name: 'new.png', images: ['actual'] }] });

    expect(text.split('\n')).toContain('  Snapshots: export.png (expected, actual, diff), new.png (actual)');
  });

  it('leaves out the sections a failure has no data for', () => {
    expect(formatFailureText(EXPORT_FAILURE)).toBe(
      [
        'tests/export.spec.ts::exports a CSV',
        '  tests/export.spec.ts:6 · timedOut',
        '  Error: locator.click: Test timeout of 30000ms exceeded.',
        '  at tests/pages/export-page.ts:22:15',
        '  Call log:',
        "    - waiting for locator('#export')",
        '  History: no earlier runs',
      ].join('\n'),
    );
  });
});
