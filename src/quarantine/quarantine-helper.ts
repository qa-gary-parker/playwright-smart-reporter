import * as fs from 'fs';
import type { QuarantineFile } from '../types';
import { isExpired } from './quarantine-generator';

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Entry files are relative to rootDir, or to the project root with relativeToCwd, so leading folders
// are optional: "tests/a.spec.ts" also matches "a.spec.ts".
function filePattern(file: string): string {
  const [name, ...dirs] = file.split(/[\\/]/).filter(p => p !== '..').map(escapeRegExp).reverse();
  return dirs.reverse().reduce((prefix, dir) => `(?:${prefix}${dir}[\\\\/])?`, '') + name;
}

// Playwright greps "<project> <file> <describe> <title> <tags>", joined with spaces. Match the entry's
// own file and the end of the title path, so a test that only contains the title still runs.
function entryPattern(e: { title: string; file?: string }): string {
  const title = `\\s${escapeRegExp(e.title)}(?:\\s+@(?:quarantine\\([^)]*\\)|\\S+))*$`;
  return e.file ? `(?:^|\\s)${filePattern(e.file)}(?=\\s).*${title}` : title;
}

export function getQuarantinedPattern(quarantineFile?: string): RegExp | undefined {
  const filePath = quarantineFile ?? '.smart-quarantine.json';

  if (!fs.existsSync(filePath)) {
    return undefined;
  }

  const data: QuarantineFile = JSON.parse(fs.readFileSync(filePath, 'utf-8'));

  // An entry past its expiresAt no longer excludes its test: the run reports the
  // expiry and the noExpiredQuarantine gate flags it, so the test must run again.
  const active = (data.entries ?? []).filter(e => !isExpired(e, Date.now()));

  if (active.length === 0) {
    return undefined;
  }

  return new RegExp(active.map(entryPattern).join('|'));
}
