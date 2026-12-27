import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { markKnownFailures, readKnownFailures } from './known-failures';
import type { KnownFailure } from '../types';

const NOW = Date.parse('2026-06-01T00:00:00Z');
const clusters = (): Array<{ id: string; known?: KnownFailure }> => [{ id: 'aaaa' }, { id: 'bbbb' }];

describe('markKnownFailures', () => {
  it('marks the cluster an entry names and leaves the others', () => {
    const list = clusters();
    const result = markKnownFailures(list, [{ clusterId: 'aaaa', ticket: 'QA-1', reason: 'backend bug', expiresAt: '2026-07-01' }], NOW);
    expect(list).toEqual([{ id: 'aaaa', known: { ticket: 'QA-1', reason: 'backend bug', expiresAt: '2026-07-01' } }, { id: 'bbbb' }]);
    expect(result).toEqual({ expired: [], unmatched: [] });
  });

  it('does not mark a cluster from an expired entry', () => {
    const list = clusters();
    const entry = { clusterId: 'aaaa', ticket: 'QA-1', expiresAt: '2026-05-31T23:59:59Z' };
    expect(markKnownFailures(list, [entry], NOW)).toEqual({ expired: [entry], unmatched: [] });
    expect(list).toEqual([{ id: 'aaaa' }, { id: 'bbbb' }]);
  });

  it('returns an entry whose cluster is not in the run and changes nothing', () => {
    const list = clusters();
    const entry = { clusterId: 'zzzz', ticket: 'QA-2' };
    expect(markKnownFailures(list, [entry], NOW)).toEqual({ expired: [], unmatched: [entry] });
    expect(list).toEqual([{ id: 'aaaa' }, { id: 'bbbb' }]);
  });

  it('replaces a mark the clusters already had', () => {
    const list = [{ id: 'aaaa', known: { ticket: 'OLD-1' } }, { id: 'bbbb' }];
    markKnownFailures(list, [{ clusterId: 'bbbb' }], NOW);
    expect(list).toEqual([{ id: 'aaaa' }, { id: 'bbbb', known: {} }]);
  });
});

describe('readKnownFailures', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'known-failures-'));
  const file = path.join(dir, '.smart-known-failures.json');
  const write = (content: unknown) => fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  afterEach(() => fs.rmSync(file, { force: true }));

  it('returns undefined when the file does not exist', () => {
    expect(readKnownFailures(file)).toBeUndefined();
  });

  it('returns the entries', () => {
    write({ entries: [{ clusterId: 'aaaa', ticket: 'QA-1' }] });
    expect(readKnownFailures(file)).toEqual([{ clusterId: 'aaaa', ticket: 'QA-1' }]);
  });

  it.each([
    ['text that is not JSON', '{', 'is not valid JSON'],
    ['a file without entries', {}, 'needs a list of entries'],
    ['null', null, 'needs a list of entries'],
    ['an entry without a clusterId', { entries: [{ ticket: 'QA-1' }] }, 'entries[0] needs a clusterId'],
    ['an entry that is not an object', { entries: [null] }, 'entries[0] needs a clusterId'],
    ['an expiresAt that is not a date', { entries: [{ clusterId: 'aaaa', expiresAt: 'next week' }] }, 'entries[0] ("aaaa") has an invalid expiresAt "next week"'],
  ])('throws on %s', (_name, content, message) => {
    write(content);
    expect(() => readKnownFailures(file)).toThrow(`${file}`);
    expect(() => readKnownFailures(file)).toThrow(message);
  });
});
