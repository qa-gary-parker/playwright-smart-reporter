import * as fs from 'fs';
import * as path from 'path';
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

// The reporter writes .smart-quarantine.json under Playwright's rootDir (the
// testDir), while this helper typically runs from the project root. When no
// explicit path is given and the file is not in the current directory, probe
// one level of subdirectories (skipping node_modules, .git and dist) so the
// default scaffold (testDir: './tests') is found too.
function findQuarantineFile(): string | undefined {
  if (fs.existsSync('.smart-quarantine.json')) {
    return '.smart-quarantine.json';
  }
  const skip = new Set(['node_modules', '.git', 'dist']);
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync('.', { withFileTypes: true });
  } catch {
    return undefined;
  }
  const dirs = entries
    .filter(e => e.isDirectory() && !skip.has(e.name) && !e.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const dir of dirs) {
    const candidate = path.join(dir.name, '.smart-quarantine.json');
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

export function getQuarantinedPattern(quarantineFile?: string): RegExp | undefined {
  const filePath = quarantineFile ?? findQuarantineFile();

  if (!filePath || !fs.existsSync(filePath)) {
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
