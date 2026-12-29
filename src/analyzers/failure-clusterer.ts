import * as crypto from 'crypto';
import type { TestResultData, FailureCluster, ClusterTracking, ResolvedCluster, TestHistory, CIInfo, RunSummary, FailureCategory } from '../types';
import { commitRange } from './commit-range';
import { parseError, type StackFrame } from '../utils/error-stack';
import { isPassedTest } from '../utils/flakiness';
import { stripAnsiCodes, truncate } from '../utils/sanitizers';

export interface FailureFingerprint {
  /**
   * First 16 hex characters of a SHA-256 over the type, masked message, failing file and locator. The line is left
   * out, so the same failure keeps its id in every run, on every machine, and when lines move.
   */
  id: string;
  /** Matcher or masked first message line, then the locator and the failing file:line. */
  label: string;
}

// Retries, waits and element states in Playwright's call log change from run to run.
const CALL_LOG = /^\s*Call log:/m;
const MATCHER = /expect(?:\.\w+)?\(.*?\)\s*\.\s*(not\s*\.\s*)?(\w+)/;
// One level of nested parentheses covers filter({ has: locator(...) }) and getByText('Pay (now)').
const LOCATOR = /\b(?:locator|frameLocator|getBy[A-Z][A-Za-z]*)\((?:[^()]|\([^()]*\))*\)(?:\.[A-Za-z]+\((?:[^()]|\([^()]*\))*\))*/;
const URL_PATTERN = /\b[a-z][a-z\d+.-]*:\/\/[^\s'"`<>()]+/gi;
// A quote that touches a word character is an apostrophe ("can't"), not a delimiter.
const QUOTED = /(?<!\w)(?:"[^"\n]*"|'[^'\n]*'|`[^`\n]*`)(?!\w)/g;
// Two or more segments after "/" or a drive letter. The lookbehind skips relative paths, dates and "and/or".
const ABSOLUTE_PATH = /(?<![\w<>/\\.-])(?:[A-Za-z]:[\\/]|\/)(?:[\w.@+-]+[\\/])+[\w.@+-]+/g;
const UUID = /(?<![\da-z])[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}(?![\da-z])/gi;
// 0x literals, or 8+ hex characters with at least one digit and one letter; plain numbers fall to DIGITS.
const HEX_ID = /(?<![\da-z])(?:0x[\da-f]+|(?=[a-f]*\d)(?=\d*[a-f])[\da-f]{8,})(?![\da-z])/gi;
const DIGITS = /\d+(?:\.\d+)*/g;
const LABEL_MAX = 80;

const toPosix = (p: string) => p.replace(/\\/g, '/');

function maskIds(text: string): string {
  return text.replace(UUID, '<uuid>').replace(HEX_ID, '<hex>');
}

function maskMessage(line: string): string {
  const masked = line
    .replace(URL_PATTERN, '<url>')
    .replace(QUOTED, '<str>')
    .replace(ABSOLUTE_PATH, (p) => `<path>/${p.split(/[\\/]/).pop()}`);
  return maskIds(masked).replace(DIGITS, '<n>');
}

// errorLocation and test.file are relative to the Playwright rootDir; stack frames are absolute, so only their line is used.
function failureLocation(test: Pick<TestResultData, 'errorLocation' | 'file'>, frames: StackFrame[]): { file: string; line?: number } {
  if (test.errorLocation) return { file: toPosix(test.errorLocation.file), line: test.errorLocation.line };
  const file = toPosix(test.file);
  const spec = file.replace(/^(\.\.?\/)+/, '');
  const frame = frames.find((f) => {
    const frameFile = toPosix(f.file);
    return frameFile === spec || frameFile.endsWith(`/${spec}`);
  });
  return { file, line: frame?.line };
}

/**
 * Fingerprints a failure by error type, masked message, failing location and locator, so failures with one root
 * cause share an id while different elements or code paths do not.
 */
export function fingerprintFailure(test: Pick<TestResultData, 'error' | 'errorLocation' | 'file'>): FailureFingerprint {
  const { message, frames } = parseError(stripAnsiCodes(test.error ?? ''));
  const lines = message
    .split(CALL_LOG)[0]
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
  const firstLine = lines[0] ?? '';
  const masked = lines.map(maskMessage);

  const matcher = MATCHER.exec(firstLine);
  const assertion = matcher ? `${matcher[1] ? 'not.' : ''}${matcher[2]}` : '';
  const type = assertion ? `expect.${assertion}` : (/^\w*(?:Error|Exception)\b/.exec(firstLine)?.[0] ?? '');
  const rawLocator = LOCATOR.exec(message)?.[0];
  const locator = rawLocator ? maskIds(rawLocator.replace(/\s+/g, ' ')) : '';
  const location = failureLocation(test, frames);

  const what = assertion || truncate((masked[0] ?? '').replace(/^Error\b:?\s*/, '') || 'Unknown Error', LABEL_MAX);
  const at = location.line === undefined ? location.file : `${location.file}:${location.line}`;
  const label = `${what}${locator ? ` on ${locator}` : ''}${at ? ` at ${at}` : ''}`;
  const id = crypto.createHash('sha256').update([type, masked.join('\n'), location.file, locator].join('\0')).digest('hex').slice(0, 16);
  return { id, label };
}

const SNAPSHOT = /\b(?:toHaveScreenshot|toMatchSnapshot|toMatchAriaSnapshot)\b/;
// A missing baseline and a negated match name no matcher.
const SNAPSHOT_MESSAGE = /^(?:Error: )?(?:A snapshot doesn't exist at|(?:Screenshot|Snapshot) comparison failed)/m;
// A custom expect message pushes the matcher call below the first line.
const EXPECT_LINE = /^(?:Error: )?expect(?:\.\w+)?\(.*/m;
// Hook, fixture, teardown and modifier timeouts.
const RUNNER_TIMEOUT = /(?:hook|modifier|Worker teardown) timeout of \d+ms|Fixture "[^"\n]*" timeout of \d+ms|exceeded the test timeout of \d+ms/;
// The short messages match only as a whole line, because an app can say "Your page has been closed".
const INFRASTRUCTURE = /Target page, context or browser has been closed|^(?:\w*Error: )?(?:\w+\.\w+: )?(?:Protocol error \([\w.]+\): )?(?:(?:Target|Page|Context|Browser)(?: has been)? closed|Frame was detached)\.?$|browserType\.(?:launch|connect)|Executable doesn't exist|worker process exited|(?:Target|Page) crashed/m;
const NETWORK = /net::ERR_|NS_ERROR_|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|fetch failed|socket hang up/;
const NAVIGATION = /\b(?:page|frame)\.(?:goto|reload|goBack|goForward|waitForURL|waitForNavigation)\b/;

export function categorizeFailure(error: string): FailureCategory {
  const message = parseError(stripAnsiCodes(error)).message;
  const head = message.split(CALL_LOG)[0];
  const firstLine = head.trim().split(/\r?\n/)[0];
  const expectLine = EXPECT_LINE.exec(head)?.[0] ?? '';
  if (SNAPSHOT.test(firstLine) || SNAPSHOT.test(expectLine) || SNAPSHOT_MESSAGE.test(head)) return 'snapshot';
  if (head.includes('strict mode violation')) return 'locator';
  // An assertion comes before the text rules: its received value can hold any of them.
  if (MATCHER.test(firstLine) || MATCHER.test(expectLine) || /^AssertionError\b/.test(firstLine) || (/^Expected\b/m.test(head) && /^Received\b/m.test(head))) {
    return head.includes('element(s) not found') ? 'locator' : 'assertion';
  }
  if (INFRASTRUCTURE.test(head)) return 'infrastructure';
  if (NETWORK.test(head)) return 'network';
  if (NAVIGATION.test(firstLine)) return 'navigation';
  if (/waiting for (?:locator\(|getBy|frameLocator\(|selector)/.test(message)) return 'locator';
  if (/Test timeout of|Timeout \d+ms exceeded|TimeoutError/.test(head) || RUNNER_TIMEOUT.test(head)) return 'timeout';
  if (/^(?:TypeError|ReferenceError|SyntaxError|RangeError)\b/.test(firstLine)) return 'test-code';
  return 'other';
}

/**
 * Sets the tracking of each cluster from the cluster ids that history saved, and returns the clusters of the
 * baseline run that went away this run (undefined without a baseline run).
 */
export function trackClusters(
  clusters: FailureCluster[],
  results: TestResultData[],
  history: TestHistory,
  current: { runId: string; timestamp: string; ciInfo?: CIInfo },
  baselineRunId?: string,
): ResolvedCluster[] | undefined {
  // An earlier attempt of this run is replaced by this one
  const runs = (history.summaries ?? []).filter((s) => s.runId !== current.runId);
  // runId -> cluster id -> tests that failed with it, and runId -> tests that passed
  const failed = new Map<string, Map<string, string[]>>();
  const passed = new Map<string, Set<string>>();
  // runIds with a failure saved without a cluster id: before 4.0.0, or with clustering off
  const unclustered = new Set<string>();
  for (const [testId, entries] of Object.entries(history.tests)) {
    for (const e of entries) {
      if (!e.runId) continue;
      if (e.clusterId) {
        const byCluster = failed.get(e.runId) ?? new Map<string, string[]>();
        byCluster.set(e.clusterId, [...(byCluster.get(e.clusterId) ?? []), testId]);
        failed.set(e.runId, byCluster);
      } else if (e.passed && !e.skipped) {
        passed.set(e.runId, (passed.get(e.runId) ?? new Set()).add(testId));
      } else if (!e.skipped) {
        unclustered.add(e.runId);
      }
    }
  }
  // Without runs, or with failures but no cluster ids, history cannot tell a new cluster from an old one: no tracking
  const tracked = runs.length > 0 && (runs.some((r) => failed.has(r.runId)) || !runs.some((r) => unclustered.has(r.runId)));

  for (const cluster of tracked ? clusters : []) {
    const testsIn = runs.map((r) => failed.get(r.runId)?.get(cluster.id) ?? []);
    const tests = new Set([...cluster.tests.map((t) => t.testId), ...testsIn.flat()]);
    let status: ClusterTracking['status'] = 'new';
    let start = runs.length;
    let wentAway = false;
    let lastPassed: RunSummary | undefined;
    // Newest run first. A run where none of its tests ran, or that saved no cluster ids, neither counts nor ends the streak.
    for (let i = runs.length - 1; i >= 0; i--) {
      if (testsIn[i].length > 0) {
        if (wentAway) {
          status = 'regressed';
          break;
        }
        status = 'recurring';
        start = i;
      } else if ([...tests].some((t) => passed.get(runs[i].runId)?.has(t))) {
        lastPassed ??= runs[i];
        if (status === 'recurring') break;
        wentAway = true;
      }
    }
    const first = runs[start] ?? current;
    const sinceCommit = first.ciInfo?.commit;
    const commits = commitRange(lastPassed, first);
    cluster.tracking = {
      status,
      runs: testsIn.slice(start).filter((t) => t.length > 0).length + 1,
      since: first.timestamp,
      ...(sinceCommit && { sinceCommit }),
      trend: [...testsIn.map((t) => t.length), cluster.count],
      ...(commits && { commits }),
    };
  }

  if (!baselineRunId) return undefined;
  const now = new Set(clusters.map((c) => c.id));
  const passedNow = new Set(results.filter(isPassedTest).map((r) => r.testId));
  const resolved: ResolvedCluster[] = [];
  for (const [id, testIds] of failed.get(baselineRunId) ?? []) {
    const recovered = testIds.filter((t) => passedNow.has(t));
    if (!now.has(id) && recovered.length > 0) resolved.push({ id, testIds: recovered });
  }
  return resolved;
}

/**
 * Clusters similar test failures together for better analysis and reporting
 */
export class FailureClusterer {
  /**
   * Cluster failed tests by failure fingerprint
   * Excludes expected failures (tests marked with test.fail() that actually fail)
   */
  clusterFailures(results: TestResultData[]): FailureCluster[] {
    // Only cluster truly unexpected failures - exclude expected failures (Issue #16)
    const failedTests = results.filter(r =>
      (r.status === 'failed' || r.status === 'timedOut') &&
      r.outcome !== 'expected'  // Exclude expected failures
    );

    const clusters = new Map<string, FailureCluster>();
    for (const test of failedTests) {
      const { id, label } = fingerprintFailure(test);
      const cluster = clusters.get(id);
      if (cluster) {
        cluster.tests.push(test);
        cluster.count = cluster.tests.length;
      } else {
        clusters.set(id, { id, errorType: label, category: categorizeFailure(test.error ?? ''), count: 1, tests: [test] });
      }
    }
    return [...clusters.values()];
  }

  /**
   * Assign cluster information to test results
   * @param results - Array of test results
   * @param clusters - Array of failure clusters
   */
  assignClusters(results: TestResultData[], clusters: FailureCluster[]): void {
    // Create a map of test ID to cluster for quick lookup
    const testToCluster = new Map<string, FailureCluster>();

    for (const cluster of clusters) {
      // Add null check for cluster.tests
      if (!cluster.tests || !Array.isArray(cluster.tests)) {
        continue;
      }

      for (const test of cluster.tests) {
        testToCluster.set(test.testId, cluster);
      }
    }

    // Assign cluster info to each test
    for (const test of results) {
      const cluster = testToCluster.get(test.testId);
      if (cluster) {
        test.failureCluster = {
          id: cluster.id,
          errorType: cluster.errorType,
          category: cluster.category,
          count: cluster.count,
          tests: [], // Don't include full test array to avoid circular refs
          aiSuggestion: cluster.aiSuggestion,
          tracking: cluster.tracking,
        };
      }
    }
  }

  /**
   * Get largest clusters (most common failures)
   */
  getLargestClusters(clusters: FailureCluster[], limit: number = 5): FailureCluster[] {
    return clusters
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);
  }

  /**
   * Get cluster summary for reporting
   */
  getClusterSummary(cluster: FailureCluster): string {
    const plural = cluster.count === 1 ? 'test' : 'tests';
    return `${cluster.errorType}: ${cluster.count} ${plural} affected`;
  }
}
