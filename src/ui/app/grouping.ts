import { workerSlot } from '../../analyzers/environment';
import { isFailing, suiteNames, type ReportData, type ReportTest } from './data';

export const GROUP_BYS = ['cluster', 'file', 'project', 'suite', 'tag', 'status', 'grade', 'owner', 'category', 'worker', 'shard', 'none'] as const;
export type GroupBy = (typeof GROUP_BYS)[number];

export interface Group {
  key: string;
  label: string;
  mono: boolean;
  tests: ReportTest[];
}

type GroupData = Pick<ReportData, 'clusters'> & Partial<Pick<ReportData, 'meta' | 'efficiency'>>;

interface Grouping {
  label: string;
  mono: boolean;
  keys: (t: ReportTest, clusters: Map<string, string>, data: GroupData) => string[];
  name?: (key: string, clusters: Map<string, string>) => string;
}

const NONE = '(none)';

export const GROUPINGS: Record<GroupBy, Grouping> = {
  // Keyed by id: two clusters can share a label.
  cluster: {
    label: 'Cluster',
    mono: true,
    keys: (t, c) => [t.clusterId && c.has(t.clusterId) ? t.clusterId : 'Not clustered'],
    name: (key, c) => c.get(key) ?? key,
  },
  file: { label: 'File', mono: true, keys: (t) => [t.file] },
  project: { label: 'Project', mono: false, keys: (t) => [t.project ?? NONE] },
  suite: { label: 'Suite', mono: false, keys: (t) => [suiteNames(t).join(' › ') || NONE] },
  tag: { label: 'Tag', mono: true, keys: (t) => (t.tags?.length ? [...new Set(t.tags)] : [NONE]) },
  status: { label: 'Status', mono: false, keys: (t) => [isFailing(t) ? 'failed' : t.outcome === 'flaky' ? 'flaky' : t.status] },
  grade: { label: 'Grade', mono: false, keys: (t) => [t.stabilityScore ? `Grade ${t.stabilityScore.grade}` : NONE] },
  owner: { label: 'Owner', mono: true, keys: (t) => (t.owners?.length ? [...new Set(t.owners)] : ['Unowned']) },
  category: { label: 'Category', mono: false, keys: (t) => [t.category ?? NONE] },
  // merge-reports does not record which shard ran a test, and every shard numbers its workers from 0
  worker: {
    label: 'Worker',
    mono: false,
    keys: (t, _, d) => [d.efficiency?.merged ? 'Not recorded in a merged report' : workerSlot(t) === undefined ? NONE : `Worker ${workerSlot(t)}`],
  },
  shard: { label: 'Shard', mono: false, keys: (_, __, d) => [d.meta?.shard ? `Shard ${d.meta.shard.current} of ${d.meta.shard.total}` : NONE] },
  none: { label: 'None', mono: false, keys: () => [''] },
};

function rank(tests: ReportTest[]): number[] {
  return [
    tests.some((t) => t.signals.includes('new-failure')) ? 1 : 0,
    tests.filter(isFailing).length,
    tests.length,
  ];
}

function byPriority(a: ReportTest, b: ReportTest): number {
  const score = (t: ReportTest) =>
    (t.signals.includes('new-failure') ? 8 : 0) + (isFailing(t) ? 4 : 0) + (t.signals.includes('regression') ? 2 : 0) + (t.signals.includes('flaky') ? 1 : 0);
  return score(b) - score(a);
}

export function groupTests(tests: ReportTest[], by: GroupBy, data: GroupData): Group[] {
  const clusters = new Map(data.clusters.map((c) => [c.id, c.errorType]));
  const grouping = GROUPINGS[by];
  const map = new Map<string, ReportTest[]>();
  for (const t of tests) {
    for (const key of grouping.keys(t, clusters, data)) map.set(key, [...(map.get(key) ?? []), t]);
  }
  return [...map.entries()]
    .map(([key, ts]) => ({ key, label: grouping.name?.(key, clusters) ?? key, mono: grouping.mono, tests: [...ts].sort(byPriority) }))
    .sort((a, b) => {
      const [ra, rb] = [rank(a.tests), rank(b.tests)];
      for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return rb[i] - ra[i];
      return a.label.localeCompare(b.label);
    });
}
