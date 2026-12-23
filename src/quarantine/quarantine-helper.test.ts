import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getQuarantinedPattern } from './quarantine-helper';

function writeQuarantine(dir: string, entries: unknown[]): string {
  const file = path.join(dir, '.smart-quarantine.json');
  fs.writeFileSync(
    file,
    JSON.stringify({ generatedAt: '2026-11-01T00:00:00.000Z', threshold: 0.3, entries })
  );
  return file;
}

// Playwright greps "<project> <file> <describe> <title> <tags>", joined with spaces
function titlePath(file: string, ...parts: string[]): string {
  return ` chromium ${file} ${parts.join(' ')}`;
}

describe('getQuarantinedPattern', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quarantine-helper-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('returns undefined when the file does not exist', () => {
    expect(getQuarantinedPattern(path.join(dir, 'missing.json'))).toBeUndefined();
  });

  it('returns undefined when there are no entries', () => {
    expect(getQuarantinedPattern(writeQuarantine(dir, []))).toBeUndefined();
  });

  it('excludes the quarantined test in its own file', () => {
    const file = writeQuarantine(dir, [
      { testId: 'a.spec.js::flaky by env', title: 'flaky by env', file: 'a.spec.js' },
    ]);
    const pattern = getQuarantinedPattern(file)!;
    expect(pattern.test(titlePath('a.spec.js', 'flaky by env'))).toBe(true);
    expect(pattern.test(titlePath('a.spec.js', 'checkout', 'flaky by env'))).toBe(true);
  });

  it('does not exclude the same title in a different file', () => {
    const file = writeQuarantine(dir, [
      { testId: 'a.spec.js::flaky by env', title: 'flaky by env', file: 'a.spec.js' },
    ]);
    const pattern = getQuarantinedPattern(file)!;
    expect(pattern.test(titlePath('q/b.spec.js', 'flaky by env'))).toBe(false);
    expect(pattern.test(titlePath('q/b.spec.js', 'unrelated'))).toBe(false);
  });

  it('does not exclude titles that merely contain the quarantined title', () => {
    const file = writeQuarantine(dir, [
      { testId: 'a.spec.js::flaky by env', title: 'flaky by env', file: 'a.spec.js' },
      { testId: 'a.spec.js::pays', title: 'pays', file: 'a.spec.js' },
    ]);
    const pattern = getQuarantinedPattern(file)!;
    expect(pattern.test(titlePath('a.spec.js', 'not flaky by environment'))).toBe(false);
    expect(pattern.test(titlePath('a.spec.js', 'checkout', 'flaky by env on mobile'))).toBe(false);
    expect(pattern.test(titlePath('checkout.spec.ts', 'repays order'))).toBe(false);
  });

  it('still matches when the title path carries trailing tags', () => {
    const file = writeQuarantine(dir, [
      { testId: 'a.spec.js::pays', title: 'pays', file: 'a.spec.js' },
    ]);
    const pattern = getQuarantinedPattern(file)!;
    expect(pattern.test(titlePath('a.spec.js', 'pays') + ' @smoke @fast')).toBe(true);
  });

  it('falls back to an exact-title match for entries without a file', () => {
    const file = writeQuarantine(dir, [
      { testId: '::pays', title: 'pays', file: '' },
    ]);
    const pattern = getQuarantinedPattern(file)!;
    expect(pattern.test(titlePath('a.spec.js', 'pays'))).toBe(true);
    expect(pattern.test(titlePath('a.spec.js', 'repays order'))).toBe(false);
  });

  it('escapes regex metacharacters in file and title', () => {
    const file = writeQuarantine(dir, [
      { testId: 'a.spec.js::pays (fast)', title: 'pays (fast)', file: 'a.spec.js' },
    ]);
    const pattern = getQuarantinedPattern(file)!;
    expect(pattern.test(titlePath('a.spec.js', 'pays (fast)'))).toBe(true);
    expect(pattern.test(titlePath('a.spec.js', 'pays fast'))).toBe(false);
  });

  it('excludes entries past their expiresAt', () => {
    const file = writeQuarantine(dir, [
      { testId: 'a.spec.js::pays', title: 'pays', file: 'a.spec.js', expiresAt: '2020-01-01T00:00:00.000Z' },
      { testId: 'a.spec.js::ships', title: 'ships', file: 'a.spec.js', expiresAt: '2999-01-01T00:00:00.000Z' },
    ]);
    const pattern = getQuarantinedPattern(file)!;
    expect(pattern.test(titlePath('a.spec.js', 'ships'))).toBe(true);
    expect(pattern.test(titlePath('a.spec.js', 'pays'))).toBe(false);
  });

  it('returns undefined when every entry is expired', () => {
    const file = writeQuarantine(dir, [
      { testId: 'a.spec.js::pays', title: 'pays', file: 'a.spec.js', expiresAt: '2020-01-01T00:00:00.000Z' },
    ]);
    expect(getQuarantinedPattern(file)).toBeUndefined();
  });

  it.each(['@quarantine(PAY-14)', '@quarantine(https://jira.example.com/browse/PAY-14)', '@quarantine(PAY-14, PAY-15)'])('matches a test tagged %s', (tag) => {
    const file = writeQuarantine(dir, [{ testId: 'a.spec.js::pays', title: 'pays', file: 'a.spec.js' }]);
    expect(getQuarantinedPattern(file)!.test(titlePath('a.spec.js', 'pays', '@smoke', tag, '@fast'))).toBe(true);
  });

  // relativeToCwd writes files relative to the project root; Playwright greps paths relative to rootDir
  it('matches when the entry file is relative to the project root', () => {
    const file = writeQuarantine(dir, [{ testId: 'tests/e2e/a.spec.js::pays', title: 'pays', file: 'tests/e2e/a.spec.js' }]);
    const pattern = getQuarantinedPattern(file)!;
    expect(pattern.test(titlePath('tests/e2e/a.spec.js', 'pays'))).toBe(true);
    expect(pattern.test(titlePath('e2e/a.spec.js', 'pays'))).toBe(true);
    expect(pattern.test(titlePath('other/a.spec.js', 'pays'))).toBe(false);
  });

  it('does not match a file in another folder or with a longer name', () => {
    const file = writeQuarantine(dir, [{ testId: 'a.spec.js::pays', title: 'pays', file: 'a.spec.js' }]);
    const pattern = getQuarantinedPattern(file)!;
    expect(pattern.test(titlePath('q/a.spec.js', 'pays'))).toBe(false);
    expect(pattern.test(titlePath('data.spec.js', 'pays'))).toBe(false);
  });
});
