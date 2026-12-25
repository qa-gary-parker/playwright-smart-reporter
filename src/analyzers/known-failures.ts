import type { KnownFailure, KnownFailureEntry } from '../types';
import { isExpired, readJsonFile } from '../quarantine/quarantine-generator';

export const KNOWN_FAILURES_FILE = '.smart-known-failures.json';

// undefined when the file does not exist. A file of another shape is an error, so a typo cannot hide a failure from the gates.
export function readKnownFailures(filePath: string): KnownFailureEntry[] | undefined {
  const file = readJsonFile<{ entries?: unknown } | null>(filePath);
  if (file === undefined) return undefined;
  const entries = file?.entries;
  if (!Array.isArray(entries)) throw new Error(`${filePath} is not a known-failures file: it needs a list of entries`);
  entries.forEach((e: Partial<KnownFailureEntry> | null, i) => {
    if (typeof e?.clusterId !== 'string' || !e.clusterId) throw new Error(`${filePath}: entries[${i}] needs a clusterId`);
    if (e.expiresAt !== undefined && Number.isNaN(Date.parse(String(e.expiresAt)))) {
      throw new Error(`${filePath}: entries[${i}] ("${e.clusterId}") has an invalid expiresAt "${e.expiresAt}"`);
    }
  });
  return entries as KnownFailureEntry[];
}

// Sets `known` on the clusters that a live entry names, and clears it on the others.
export function markKnownFailures<T extends { id: string; known?: KnownFailure }>(
  clusters: T[],
  entries: KnownFailureEntry[],
  now: number,
): { expired: KnownFailureEntry[]; unmatched: KnownFailureEntry[] } {
  const byId = new Map(clusters.map(c => [c.id, c]));
  for (const c of clusters) delete c.known;
  const expired = entries.filter(e => isExpired(e, now));
  const unmatched: KnownFailureEntry[] = [];
  for (const entry of entries.filter(e => !isExpired(e, now))) {
    const cluster = byId.get(entry.clusterId);
    if (!cluster) unmatched.push(entry);
    else cluster.known = { ...(entry.ticket !== undefined && { ticket: entry.ticket }), ...(entry.reason !== undefined && { reason: entry.reason }), ...(entry.expiresAt !== undefined && { expiresAt: entry.expiresAt }) };
  }
  return { expired, unmatched };
}

export function describeKnownFailureEntry(e: KnownFailureEntry): string {
  return [`cluster ${e.clusterId}`, e.ticket].filter(Boolean).join(', ');
}
