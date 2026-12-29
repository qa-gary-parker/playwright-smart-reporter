import type {
  A11ySummary,
  BrandingConfig,
  CIInfo,
  ClusterTracking,
  EnvironmentInsight,
  FlakeForecast,
  KnownFailure,
  ForecastSummary,
  QualityGateResult,
  QuarantineEntry,
  ResolvedCluster,
  RunEfficiency,
  RunSnapshotFile,
  RunSummary,
  TestResultData,
  ThemeConfig, FailureCategory
} from '../types';

export const SCHEMA_VERSION = 4;

export type Signal = 'new-failure' | 'regression' | 'flaky' | 'quarantined' | 'known' | 'slow' | 'fixed' | 'new';

export type ReportTest = Omit<TestResultData, 'failureCluster' | 'traceData' | 'screenshot'> & {
  clusterId?: string;
  // The known-failures entry of the test's cluster
  known?: KnownFailure;
  signals: Signal[];
  category?: FailureCategory;
  // Phase 7: Flake forecasting
  forecast?: FlakeForecast;
};

export interface ReportCluster {
  id: string;
  errorType: string;
  category?: FailureCategory;
  testIds: string[];
  aiSuggestion?: string;
  tracking?: ClusterTracking;
  known?: KnownFailure;
}

export interface ReportSummary {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  flaky: number;
  slow: number;
  newTests: number;
  // Passed out of the tests that ran; null when every test was skipped.
  passRate: number | null;
  duration: number;
  grades: Record<'A' | 'B' | 'C' | 'D' | 'F', number>;
}

export type ComparisonKey = 'newFailures' | 'fixedTests' | 'newTests' | 'regressions' | 'improvements' | 'notInBaseline' | 'newFlaky';

export interface ReportComparison {
  baselineRun: RunSummary;
  currentRun: RunSummary;
  changes: Record<ComparisonKey, string[]>;
}

export interface ReportFeatures {
  gallery: boolean;
  comparison: boolean;
  trends: boolean;
  traceViewer: boolean;
  historyDrilldown: boolean;
  live: boolean;
  networkLogs: boolean;
}

export interface ReportData {
  schemaVersion: typeof SCHEMA_VERSION;
  meta: {
    generatedAt: string;
    reporterVersion: string;
    runId: string;
    startTime: number;
    duration: number;
    ci?: CIInfo;
    projectName?: string;
    outputBasename: string;
    shard?: { current: number; total: number };  // Playwright's config.shard; absent unsharded and under merge-reports
  };
  config: {
    theme?: ThemeConfig;
    branding?: BrandingConfig;
    features: ReportFeatures;
    exports: { json: boolean; junit: boolean; pdf: boolean; pdfFull?: boolean; ctrf: boolean; failures: boolean };
    live?: { jsonlFile: string };
    metadataColumns?: string[];
  };
  summary: ReportSummary;
  tests: ReportTest[];
  clusters: ReportCluster[];
  // Clustering on and a baseline run only
  resolvedClusters?: ResolvedCluster[];
  trends: RunSummary[];
  comparison?: ReportComparison;
  historySnapshots?: Record<string, RunSnapshotFile>;
  gates?: QualityGateResult;
  quarantine?: { threshold?: number; entries: QuarantineEntry[] };
  ai: {
    suiteHealthSummary?: string;
    // Phase 0.5: Local model support (Ollama)
    provider?: string;
    model?: string;
    // Switched off by the options, as opposed to not configured.
    analysisOff?: boolean;
    summaryOff?: boolean;
  };
  // Phase 7: Flake forecasting
  forecastSummary?: ForecastSummary;
  // Phase 9: Ownership and routing (per-test owners/ownerSource come from TestResultData)
  ownership?: { owners: Array<{ owner: string; total: number; failed: number; flaky: number; passRate: number | null }> };
  // Phase 10: Accessibility (per-test results ride on ReportTest.a11y)
  a11y?: A11ySummary;
  // Phase 6: Code coverage
  coverage?: ReportCoverage;
  // Phase 31: CI efficiency (absent in reports written before 4.0.0)
  efficiency?: RunEfficiency;
  // Phase 32: failures that occur in one project, browser or worker slot only
  environmentInsights?: EnvironmentInsight[];
}

// Percentages follow Istanbul: floored to 2 decimals, 100 when total is 0.
export interface CoverageTotals {
  total: number;
  covered: number;
  pct: number;
}

export interface CoverageSummary {
  lines: CoverageTotals;
  functions: CoverageTotals;
  branches: CoverageTotals;
}

export interface CoverageFile extends CoverageSummary {
  path: string;
  // Hits per line summed over every test: index 0 is line 1, null is a line with no statement.
  hits: Array<number | null>;
  source?: string;
}

export interface ReportCoverage {
  summary: CoverageSummary;
  files: CoverageFile[];
}
