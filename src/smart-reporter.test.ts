import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { FullConfig, FullResult, Suite, TestCase, TestResult } from '@playwright/test/reporter';
import SmartReporter, { mergeHistories } from './smart-reporter';
import { QualityGateEvaluator } from './gates/quality-gate-evaluator';
import type { JsonExportData } from './generators/json-exporter';
import type { ReportData } from './report-data/schema';
import type { HistoryRunFile, QualityGateConfig, RunSummary, SmartReporterOptions, TestHistory, TestHistoryEntry } from './types';

vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('child_process')>();
  return { ...actual, execFileSync: vi.fn(actual.execFileSync) };
});

// The built UI files exist only in dist
vi.mock('./report-data/writer', async (importOriginal) => ({
  ...await importOriginal<typeof import('./report-data/writer')>(),
  loadUiAssets: () => ({ css: '', fonts: '', js: '' }),
}));

describe('SmartReporter options', () => {
  it('throws at creation on an unknown quality gate key, so a typo cannot pass the gate', () => {
    const qualityGates = { rules: [{ bogus: 1 }] } as unknown as QualityGateConfig;
    expect(() => new SmartReporter({ qualityGates })).toThrow(new Error(
      'unknown key "bogus" in quality gate rules[0]. Known keys: id, scope, severity, maxFailures, minPassRate, maxFlakyRate, minStabilityGrade, noNewFailures, maxA11yViolations, maxA11yCritical, maxA11ySerious, minCoverage, maxDurationRegression, noNewFlaky, noNewClusters, noExpiredQuarantine.',
    ));
  });
});

describe('mergeHistories', () => {
  let dir: string;
  const file = (name: string) => path.join(dir, name);
  const write = (name: string, history: unknown) => {
    fs.writeFileSync(file(name), typeof history === 'string' ? history : JSON.stringify(history));
    return file(name);
  };
  const read = (name: string): TestHistory => JSON.parse(fs.readFileSync(file(name), 'utf8'));

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-merge-'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('merges multiple history files', () => {
    const history1: TestHistory = {
      runs: [{ runId: 'run-1', timestamp: '2024-01-01T10:00:00Z' }],
      tests: {
        'test-1': [{ passed: true, duration: 1000, timestamp: '2024-01-01T10:00:00Z' }],
      },
      summaries: [{
        runId: 'run-1',
        timestamp: '2024-01-01T10:00:00Z',
        total: 1, passed: 1, failed: 0, skipped: 0,
        flaky: 0, slow: 0, duration: 1000, passRate: 100,
      }],
    };

    const history2: TestHistory = {
      runs: [{ runId: 'run-2', timestamp: '2024-01-02T10:00:00Z' }],
      tests: {
        'test-1': [{ passed: false, duration: 1200, timestamp: '2024-01-02T10:00:00Z' }],
        'test-2': [{ passed: true, duration: 800, timestamp: '2024-01-02T10:00:00Z' }],
      },
      summaries: [{
        runId: 'run-2',
        timestamp: '2024-01-02T10:00:00Z',
        total: 2, passed: 1, failed: 1, skipped: 0,
        flaky: 0, slow: 0, duration: 2000, passRate: 50,
      }],
    };

    mergeHistories([write('history1.json', history1), write('history2.json', history2)], file('output.json'));

    const result = read('output.json');

    // Check runs are merged and sorted by timestamp
    expect(result.runs.length).toBe(2);
    expect(result.runs[0].runId).toBe('run-1');
    expect(result.runs[1].runId).toBe('run-2');

    // Check tests are merged
    expect(Object.keys(result.tests).length).toBe(2);
    expect(result.tests['test-1'].length).toBe(2);
    expect(result.tests['test-2'].length).toBe(1);

    // Check summaries are merged
    expect(result.summaries!.length).toBe(2);
  });

  it('deduplicates runs by runId', () => {
    const history: TestHistory = {
      runs: [
        { runId: 'run-1', timestamp: '2024-01-01T10:00:00Z' },
        { runId: 'run-1', timestamp: '2024-01-01T10:00:00Z' }, // Duplicate
      ],
      tests: {},
      summaries: [],
    };

    mergeHistories([write('history.json', history)], file('output.json'));

    const result = read('output.json');

    expect(result.runs.length).toBe(1);
  });

  it('respects maxHistoryRuns limit', () => {
    const history: TestHistory = {
      runs: Array(15).fill(null).map((_, i) => ({
        runId: `run-${i}`,
        timestamp: new Date(2024, 0, i + 1).toISOString(),
      })),
      tests: {
        'test-1': Array(15).fill(null).map((_, i) => ({
          passed: true,
          duration: 1000,
          timestamp: new Date(2024, 0, i + 1).toISOString(),
        })),
      },
      summaries: Array(15).fill(null).map((_, i) => ({
        runId: `run-${i}`,
        timestamp: new Date(2024, 0, i + 1).toISOString(),
        total: 1, passed: 1, failed: 0, skipped: 0,
        flaky: 0, slow: 0, duration: 1000, passRate: 100,
      })),
    };

    mergeHistories([write('history.json', history)], file('output.json'), 10);

    const result = read('output.json');

    expect(result.runs.length).toBe(10);
    expect(result.tests['test-1'].length).toBe(10);
    expect(result.summaries!.length).toBe(10);
  });

  it('warns when history file not found', () => {
    mergeHistories([file('nonexistent.json')], file('output.json'));

    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('not found'));
  });

  it('handles parse errors gracefully', () => {
    const bad = write('bad.json', 'invalid json');

    // Should not throw
    expect(() => {
      mergeHistories([bad], file('output.json'));
    }).not.toThrow();

    expect(console.error).toHaveBeenCalledWith(`Failed to parse history file ${bad}:`, expect.any(Error));
  });

  it('uses default maxHistoryRuns of 10', () => {
    const history: TestHistory = {
      runs: Array(20).fill(null).map((_, i) => ({
        runId: `run-${i}`,
        timestamp: new Date(2024, 0, i + 1).toISOString(),
      })),
      tests: {},
      summaries: [],
    };

    mergeHistories([write('history.json', history)], file('output.json'));

    const result = read('output.json');

    expect(result.runs.length).toBe(10);
  });

  it('sorts entries by timestamp before slicing', () => {
    const history: TestHistory = {
      runs: [
        { runId: 'run-3', timestamp: '2024-01-03T10:00:00Z' },
        { runId: 'run-1', timestamp: '2024-01-01T10:00:00Z' },
        { runId: 'run-2', timestamp: '2024-01-02T10:00:00Z' },
      ],
      tests: {},
      summaries: [],
    };

    mergeHistories([write('history.json', history)], file('output.json'));

    const result = read('output.json');

    expect(result.runs[0].runId).toBe('run-1');
    expect(result.runs[1].runId).toBe('run-2');
    expect(result.runs[2].runId).toBe('run-3');
  });

  it('handles empty history files', () => {
    const history: TestHistory = {
      runs: [],
      tests: {},
      summaries: [],
    };

    mergeHistories([write('empty.json', history)], file('output.json'));

    const result = read('output.json');

    expect(result.runs).toEqual([]);
    expect(result.tests).toEqual({});
    expect(result.summaries).toEqual([]);
  });

  // #57: the same merge as the merge-history bin
  describe('shards restored from one history', () => {
    const at = (day: number) => `2024-01-0${day}T10:00:00.000Z`;
    const entry = (day: number): TestHistoryEntry => ({ passed: true, duration: 100, timestamp: at(day), runId: `run-${day}` });
    const summary = (day: number, total: number, duration = 100): RunSummary => ({
      runId: `run-${day}`, timestamp: at(day), total, passed: total, failed: 0, skipped: 0, flaky: 0, slow: 0, duration, passRate: 100,
    });
    // Runs 1 and 2 ran tests a and b. Each shard restored them, then ran one of the tests in run 3.
    const base: TestHistory = { runs: [], tests: { a: [entry(1), entry(2)], b: [entry(1), entry(2)] }, summaries: [summary(1, 2), summary(2, 2)] };
    const shard = (test: 'a' | 'b'): TestHistory => ({
      ...base,
      tests: { ...base.tests, [test]: [...base.tests[test], entry(3)] },
      summaries: [...base.summaries!, summary(3, 1, test === 'a' ? 100 : 120)],
    });
    const counts = (h: TestHistory) => ({
      entries: Object.fromEntries(Object.entries(h.tests).map(([id, e]) => [id, e.length])),
      summaries: h.summaries!.map((s) => [s.runId, s.total]),
    });

    it('keeps each run of a test once and adds the shard summaries of run 3', () => {
      mergeHistories([write('shard1.json', shard('a')), write('shard2.json', shard('b'))], file('output.json'));

      expect(counts(read('output.json'))).toEqual({
        entries: { a: 3, b: 3 },
        summaries: [['run-1', 2], ['run-2', 2], ['run-3', 2]],
      });
    });

    it('gives the same history for one file merged twice as for it merged once', () => {
      const once = write('shard1.json', shard('a'));
      mergeHistories([once], file('once.json'));
      mergeHistories([once, once], file('twice.json'));

      expect(counts(read('twice.json'))).toEqual({ entries: { a: 3, b: 2 }, summaries: [['run-1', 2], ['run-2', 2], ['run-3', 1]] });
      expect(read('twice.json')).toEqual(read('once.json'));
    });

    describe('run files with the same name in two folders', () => {
      const job = (name: string, tests: string[], timestamp = at(3)) => {
        const run: HistoryRunFile = {
          version: 1,
          summary: { ...summary(3, tests.length), timestamp },
          tests: Object.fromEntries(tests.map((t) => [t, { ...entry(3), timestamp }])),
        };
        fs.mkdirSync(file(`${name}/test-history.runs`), { recursive: true });
        fs.writeFileSync(file(`${name}/test-history.runs/run-3.json`), JSON.stringify(run));
        return write(`${name}/test-history.json`, { runs: [], tests: Object.fromEntries(Object.entries(run.tests).map(([t, e]) => [t, [e]])), summaries: [run.summary] });
      };

      it('combines two jobs that ran different tests with the same runId', () => {
        mergeHistories([job('chromium', ['a', 'b']), job('firefox', ['c'])], file('output.json'));

        expect(counts(read('output.json'))).toEqual({ entries: { a: 1, b: 1, c: 1 }, summaries: [['run-3', 3]] });
      });

      it('keeps the later attempt of a job that ran again, beside the other job', () => {
        const later = '2024-01-03T11:00:00.000Z';
        mergeHistories([job('chromium', ['a', 'b']), job('firefox', ['c']), job('chromium-2', ['a', 'b'], later), job('firefox-old', ['c'], at(2))], file('output.json'));

        const merged = read('output.json');
        expect(counts(merged)).toEqual({ entries: { a: 1, b: 1, c: 1 }, summaries: [['run-3', 3]] });
        expect([merged.tests.a[0].timestamp, merged.tests.c[0].timestamp]).toEqual([later, at(3)]);
      });
    });

    it('keeps the forecasts and drilldown snapshots of every run', () => {
      const one: TestHistory = { ...shard('a'), forecasts: { 'run-2': { a: 0.4 }, 'run-3': { a: 0.7 } } };
      const two: TestHistory = { ...shard('b'), forecasts: { 'run-2': { a: 0.4 }, 'run-3': { b: 0.2 } } };
      const drilldown = { runs: [{ runId: 'run-1', timestamp: at(1) }], runFiles: { 'run-1': './history-runs/run-1.json' } };

      mergeHistories([write('shard1.json', { ...one, ...drilldown }), write('shard2.json', two)], file('output.json'));

      const merged = read('output.json');
      expect(merged.forecasts).toEqual({ 'run-2': { a: 0.4 }, 'run-3': { a: 0.7, b: 0.2 } });
      expect(merged.runFiles).toEqual({ 'run-1': './history-runs/run-1.json' });
    });

    it('drops the forecasts and drilldown snapshots of runs that maxHistoryRuns leaves out', () => {
      const history: TestHistory = {
        ...shard('a'),
        runs: [1, 2, 3].map((day) => ({ runId: `run-${day}`, timestamp: at(day) })),
        runFiles: { 'run-1': './history-runs/run-1.json', 'run-3': './history-runs/run-3.json' },
        forecasts: { 'run-1': { a: 0.1 }, 'run-3': { a: 0.7 } },
      };

      mergeHistories([write('history.json', history)], file('output.json'), 2);

      const merged = read('output.json');
      expect(merged.summaries!.map((s) => s.runId)).toEqual(['run-2', 'run-3']);
      expect(merged.forecasts).toEqual({ 'run-3': { a: 0.7 } });
      expect(merged.runFiles).toEqual({ 'run-3': './history-runs/run-3.json' });
    });

    // #67: run files copied beside a history file merge with it
    it('reads the run files in the .runs folder beside each history file', () => {
      fs.mkdirSync(file('history.runs'));
      for (const [n, test] of [[1, 'a'], [2, 'b']] as const) {
        const run: HistoryRunFile = { version: 1, summary: summary(3, 1), tests: { [test]: entry(3) } };
        write(`history.runs/run-3.shard-${n}-of-2.json`, run);
      }

      mergeHistories([write('history.json', base)], file('output.json'));

      expect(counts(read('output.json'))).toEqual({ entries: { a: 3, b: 3 }, summaries: [['run-1', 2], ['run-2', 2], ['run-3', 2]] });
    });
  });
});

describe('quality gates', () => {
  it('fails the run when gate evaluation throws, even when every test passed', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-gates-'));
    const exitCode = process.exitCode;
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(QualityGateEvaluator.prototype, 'evaluate').mockImplementation(() => { throw new Error('boom'); });
    try {
      const reporter = new SmartReporter({ qualityGates: { maxFailures: 0 } });
      reporter.onBegin({ rootDir: dir } as FullConfig, { allTests: () => [] } as unknown as Suite);
      expect(await reporter.onEnd({ status: 'passed', duration: 5 } as FullResult)).toEqual({ status: 'failed' });
    } finally {
      process.exitCode = exitCode;
      vi.restoreAllMocks();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('known failures', () => {
  let dir: string;
  let exitCode: typeof process.exitCode;
  let log: MockInstance;
  let warn: MockInstance;

  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'smart-known-')));
    exitCode = process.exitCode;
    log = vi.spyOn(console, 'log').mockImplementation(() => {});
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    process.exitCode = exitCode;
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // One run of one failing test with a maxFailures: 0 gate that leaves known failures out
  async function run(options: SmartReporterOptions = {}) {
    const results: TestResult[] = [];
    const test = {
      id: 'checkout', title: 'checkout', retries: 0, expectedStatus: 'passed', results, repeatEachIndex: 0, tags: [], annotations: [],
      location: { file: path.join(dir, 'checkout.spec.ts'), line: 1, column: 1 },
      titlePath: () => ['', 'checkout.spec.ts', 'checkout'],
      outcome: () => 'unexpected',
    } as unknown as TestCase;
    const reporter = new SmartReporter({ exportJson: true, qualityGates: { maxFailures: 0, excludeKnownFailures: true }, ...options });
    reporter.onBegin({ rootDir: dir } as FullConfig, { allTests: () => [test] } as unknown as Suite);
    const result = { retry: 0, status: 'failed', duration: 5, startTime: new Date(), errors: [{ message: 'Error: checkout broke' }], attachments: [], steps: [], stdout: [], stderr: [] } as unknown as TestResult;
    results.push(result);
    await reporter.onTestEnd(test, result);
    await reporter.onEnd({ status: 'failed', duration: 5 } as FullResult);
    const json: JsonExportData = JSON.parse(fs.readFileSync(path.join(dir, 'smart-report-data.json'), 'utf8'));
    const logged = [...log.mock.calls, ...warn.mock.calls].map((c) => c.join(' ')).filter((l) => /known failure/i.test(l));
    log.mockClear();
    warn.mockClear();
    return { gate: json.qualityGates?.rules.map((r) => [r.passed, r.actual]), known: json.failureClusters?.map((c) => c.known), id: json.failureClusters![0].id, logged };
  }

  const write = (content: unknown, name = '.smart-known-failures.json') => fs.writeFileSync(path.join(dir, name), JSON.stringify(content));

  it('counts the failure when there is no known-failures file', async () => {
    expect(await run()).toMatchObject({ gate: [[false, '1']], known: [undefined], logged: [] });
  });

  it('marks the cluster the file names and leaves its test out of the gate', async () => {
    const { id } = await run();
    write({ entries: [{ clusterId: id, ticket: 'QA-7', reason: 'backend', expiresAt: '2999-01-01' }] });
    const file = path.join(dir, '.smart-known-failures.json');
    expect(await run()).toMatchObject({
      gate: [[true, '0 (1 known excluded)']],
      known: [{ ticket: 'QA-7', reason: 'backend', expiresAt: '2999-01-01' }],
      logged: [`   Known failures: 1 cluster(s) marked as known from ${file}`],
    });
  });

  it('reads the file that knownFailures.file names, from the folder of the report', async () => {
    const { id } = await run();
    write({ entries: [{ clusterId: id }] }, 'known.json');
    const { gate, known } = await run({ knownFailures: { file: 'known.json' } });
    expect([gate, known]).toEqual([[[true, '0 (1 known excluded)']], [{}]]);
  });

  it('marks nothing for an expired entry, counts the failure again and names the entry once', async () => {
    const { id } = await run();
    write({ entries: [{ clusterId: id, ticket: 'QA-7', expiresAt: '2020-01-01' }] });
    expect(await run()).toMatchObject({ gate: [[false, '1']], known: [undefined], logged: [`   Known failure expired 2020-01-01: cluster ${id}, QA-7`] });
  });

  it('names an entry whose cluster is not in the run once, and changes nothing', async () => {
    write({ entries: [{ clusterId: 'feedfacefeedface', ticket: 'QA-9' }] });
    expect(await run()).toMatchObject({ gate: [[false, '1']], known: [undefined], logged: ['   Known failure not in this run: cluster feedfacefeedface, QA-9'] });
  });

  it('warns and counts every failure when the file has another shape', async () => {
    const { id } = await run();
    write({ entries: [{ clusterId: id, expiresAt: 'soon' }] });
    const file = path.join(dir, '.smart-known-failures.json');
    expect(await run()).toMatchObject({
      gate: [[false, '1']], known: [undefined],
      logged: [`⚠️  Known failures were not applied: ${file}: entries[0] ("${id}") has an invalid expiresAt "soon"`],
    });
  });
});

describe('history drilldown', () => {
  it.each([
    ['in the folder name', 'reports/{project}/history.json'],
    ['in the file name', 'reports/{project}-history.json'],
  ])('embeds the snapshots of past runs with {project} %s', async (_, historyFile) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-drilldown-'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    let snapshots: ReportData['historySnapshots'];
    const run = async (runId: string) => {
      const results: TestResult[] = [];
      const test = {
        id: 'pay', title: 'pay', retries: 0, expectedStatus: 'passed', results, repeatEachIndex: 0, tags: [], annotations: [],
        location: { file: path.join(dir, 'pay.spec.ts'), line: 1, column: 1 },
        titlePath: () => ['', 'pay.spec.ts', 'pay'],
        outcome: () => 'expected',
      } as unknown as TestCase;
      const reporter = new SmartReporter({
        historyFile, runId, projectName: 'shop', enableHistoryDrilldown: true,
        onData: (data) => { snapshots = data.historySnapshots; },
      });
      reporter.onBegin({ rootDir: dir } as FullConfig, { allTests: () => [test] } as unknown as Suite);
      const result = { retry: 0, status: 'passed', duration: 5, startTime: new Date(), errors: [], attachments: [], steps: [], stdout: [], stderr: [] } as unknown as TestResult;
      results.push(result);
      await reporter.onTestEnd(test, result);
      await reporter.onEnd({ status: 'passed', duration: 5 } as FullResult);
    };
    try {
      await run('ci-1');
      await run('ci-2');

      expect(Object.keys(snapshots ?? {})).toEqual(['run-ci-1']);
    } finally {
      vi.restoreAllMocks();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('onData', () => {
  let dir: string;
  let warn: MockInstance<typeof console.warn>;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-on-data-'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // One failed test; the title and tags each output file holds for it
  async function run(onData: SmartReporterOptions['onData']) {
    const results: TestResult[] = [];
    const test = {
      id: 'pay', title: 'pay', retries: 0, expectedStatus: 'passed', results, repeatEachIndex: 0, tags: ['@old'], annotations: [],
      location: { file: path.join(dir, 'pay.spec.ts'), line: 1, column: 1 },
      titlePath: () => ['', 'pay.spec.ts', 'pay'],
      outcome: () => 'unexpected',
    } as unknown as TestCase;
    const reporter = new SmartReporter({ exportJson: true, exportFailures: true, assetMode: 'external', onData });
    reporter.onBegin({ rootDir: dir } as FullConfig, { allTests: () => [test] } as unknown as Suite);
    const result = {
      retry: 0, status: 'failed', duration: 5, startTime: new Date(), errors: [{ message: 'Error: pay broke' }],
      attachments: [], steps: [], stdout: [], stderr: [],
    } as unknown as TestResult;
    results.push(result);
    await reporter.onTestEnd(test, result);
    await reporter.onEnd({ status: 'failed', duration: 5 } as FullResult);

    const read = (name: string) => fs.readFileSync(path.join(dir, name), 'utf8');
    const script = read('smart-report-data.js');
    const html = JSON.parse(script.slice(script.indexOf('{'), script.lastIndexOf('}') + 1)) as ReportData;
    const json = JSON.parse(read('smart-report-data.json')) as JsonExportData;
    return {
      html: [html.tests[0].title, html.tests[0].tags],
      json: [json.tests[0].title, json.tests[0].tags],
      bundle: JSON.parse(read('smart-report-failures.json')).failures[0].title,
    };
  }

  it('writes data edited in place to the HTML report and the failure bundle, and leaves the JSON export as it was', async () => {
    expect(await run((data) => {
      data.tests[0].title = 'edited';
      data.tests[0].tags!.push('@new');
    })).toEqual({ html: ['edited', ['@old', '@new']], json: ['pay', ['@old']], bundle: 'edited' });
  });

  it('waits for an async hook and writes the data it returns', async () => {
    expect((await run(async (data) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { ...data, tests: data.tests.map((t) => ({ ...t, title: 'replaced' })) };
    })).html).toEqual(['replaced', ['@old']]);
  });

  it.each<[string, (data: ReportData) => unknown, string]>([
    ['throws', () => { throw new Error('boom'); }, 'boom'],
    ['returns something other than report data', (data) => data.tests, 'onData must return the report data, or nothing'],
  ])('warns and writes the original data when the hook %s', async (_name, hook, message) => {
    const files = await run(((data: ReportData) => {
      data.tests[0].title = 'half edited';
      return hook(data);
    }) as SmartReporterOptions['onData']);
    expect(files).toEqual({ html: ['pay', ['@old']], json: ['pay', ['@old']], bundle: 'pay' });
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('onData')).map((c) => (c[1] as Error).message)).toEqual([message]);
  });
});

describe('onEnd hook', () => {
  type Hook = NonNullable<SmartReporterOptions['onEnd']>;
  const SLACK = '🔴 Test Run Failed: 1/1 tests failed (0 passed)';
  let dir: string;
  let warn: MockInstance<typeof console.warn>;
  let exitCode: typeof process.exitCode;
  let slack: string[];

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-on-end-'));
    exitCode = process.exitCode;
    slack = [];
    vi.spyOn(console, 'log').mockImplementation(() => {});
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      slack.push(JSON.parse(init.body).text);
      return { ok: true };
    });
  });

  afterEach(() => {
    process.exitCode = exitCode;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // One failed test, a breached gate and a Slack webhook; returns the status the run ends with
  async function run(options: SmartReporterOptions) {
    const results: TestResult[] = [];
    const test = {
      id: 'pay', title: 'pay', retries: 0, expectedStatus: 'passed', results, repeatEachIndex: 0, tags: [], annotations: [],
      location: { file: path.join(dir, 'pay.spec.ts'), line: 1, column: 1 },
      titlePath: () => ['', 'pay.spec.ts', 'pay'],
      outcome: () => 'unexpected',
    } as unknown as TestCase;
    const reporter = new SmartReporter({ slackWebhook: 'https://slack.test/hook', qualityGates: { maxFailures: 0 }, ...options });
    reporter.onBegin({ rootDir: dir } as FullConfig, { allTests: () => [test] } as unknown as Suite);
    const result = {
      retry: 0, status: 'failed', duration: 5, startTime: new Date(), errors: [{ message: 'Error: pay broke' }],
      attachments: [], steps: [], stdout: [], stderr: [],
    } as unknown as TestResult;
    results.push(result);
    await reporter.onTestEnd(test, result);
    return (await reporter.onEnd({ status: 'failed', duration: 5 } as FullResult))?.status;
  }

  it('gets no full PDF when the report could not be written over the one from an earlier run', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fs.mkdirSync(path.join(dir, 'smart-report.html'));
    let files: string[] | undefined;
    await run({ exportPdf: true, exportPdfFull: true, onEnd: (_data, info) => { files = info.files; } });
    expect(files).toEqual([]);
    expect(fs.existsSync(path.join(dir, 'smart-report.pdf'))).toBe(false);
    expect(warn.mock.calls).toContainEqual(['⚠️  The HTML report was not written, so there is no full PDF']);
  });

  it('gets the data from before onData, the files written and the gate result', async () => {
    let got: unknown;
    await run({
      exportJson: true,
      onData: (data) => { data.tests[0].title = 'edited'; },
      onEnd: (data, info) => {
        got = { title: data.tests[0].title, reportPath: info.reportPath, files: info.files.map((f) => path.relative(dir, f)).sort(), gate: info.gate?.passed };
      },
    });
    expect(got).toEqual({ title: 'pay', reportPath: path.join(dir, 'smart-report.html'), files: ['smart-report-data.json', 'smart-report.html'], gate: false });
  });

  it('is awaited before the notifications are sent', async () => {
    let sentBeforeHookEnd: string[] | undefined;
    await run({
      onEnd: async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        sentBeforeHookEnd = [...slack];
      },
    });
    expect({ sentBeforeHookEnd, sent: slack }).toEqual({ sentBeforeHookEnd: [], sent: [SLACK] });
  });

  it.each<[string, Hook, string[]]>([
    ['throws', () => { throw new Error('boom'); }, ['boom']],
    ['rejects', async () => { throw new Error('boom'); }, ['boom']],
    ['sets the gate result in info to passed', (_data, info) => { info.gate!.passed = true; }, []],
    ['sets the gate result in the data to passed', (data) => { data.gates!.passed = true; }, []],
  ])('leaves the run status and the Slack message as they are when the hook %s', async (_name, hook, warnings) => {
    const onEnd = vi.fn(hook);
    expect({ status: await run({ onEnd }), slack }).toEqual({ status: 'failed', slack: [SLACK] });
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('onEnd')).map((c) => (c[1] as Error).message)).toEqual(warnings);
  });
});

describe('commits of a new failure', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'smart-commits-')));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // One GitHub run of one test at the commit c repeated, read back from the JSON export
  async function run(c: string, status: 'passed' | 'failed', options: SmartReporterOptions = {}): Promise<JsonExportData> {
    const env = { GITHUB_ACTIONS: 'true', GITHUB_EVENT_PATH: '', GITHUB_SHA: c.repeat(40), GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'acme/shop' };
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    const results: TestResult[] = [];
    const test = {
      id: 'checkout', title: 'checkout', retries: 0, expectedStatus: 'passed', results, repeatEachIndex: 0, tags: [], annotations: [],
      location: { file: path.join(dir, 'checkout.spec.ts'), line: 1, column: 1 },
      titlePath: () => ['', 'checkout.spec.ts', 'checkout'],
      outcome: () => (status === 'passed' ? 'expected' : 'unexpected'),
    } as unknown as TestCase;
    const reporter = new SmartReporter({ exportJson: true, runId: c, ...options });
    reporter.onBegin({ rootDir: dir } as FullConfig, { allTests: () => [test] } as unknown as Suite);
    const result = {
      retry: 0, status, duration: 5, startTime: new Date(), errors: status === 'failed' ? [{ message: 'Error: checkout broke' }] : [],
      attachments: [], steps: [], stdout: [], stderr: [],
    } as unknown as TestResult;
    results.push(result);
    await reporter.onTestEnd(test, result);
    await reporter.onEnd({ status, duration: 5 } as FullResult);
    return JSON.parse(fs.readFileSync(path.join(dir, 'smart-report-data.json'), 'utf8'));
  }

  const RANGE = {
    lastPassed: { commit: 'bbbbbbbb', sha: 'b'.repeat(40) },
    firstFailed: { commit: 'cccccccc', sha: 'c'.repeat(40) },
    url: `https://github.com/acme/shop/compare/${'b'.repeat(40)}...${'c'.repeat(40)}`,
  };

  it('gives a test that fails in run 3 the commits from run 2 to run 3, and its cluster the same, without calling git', async () => {
    vi.mocked(execFileSync).mockClear();
    await run('a', 'passed');
    await run('b', 'passed');
    const json = await run('c', 'failed');

    expect([json.tests[0].commits, json.failureClusters?.[0].tracking?.commits]).toEqual([RANGE, RANGE]);
    expect(vi.mocked(execFileSync)).not.toHaveBeenCalled();
  });

  it('with suspects, asks git once for the files changed in that range, and keeps the range when git cannot tell', async () => {
    await run('a', 'passed', { suspects: true });
    await run('b', 'passed', { suspects: true });
    vi.mocked(execFileSync).mockClear();
    const json = await run('c', 'failed', { suspects: true });

    expect([json.tests[0].commits, json.failureClusters?.[0].tracking?.commits]).toEqual([RANGE, RANGE]);
    expect(vi.mocked(execFileSync).mock.calls.filter((c) => c[1]?.includes('diff')).map((c) => c[1])).toEqual([
      ['-C', dir, 'diff', '--name-only', '-z', `${'b'.repeat(40)}..${'c'.repeat(40)}`],
    ]);
  });
});
