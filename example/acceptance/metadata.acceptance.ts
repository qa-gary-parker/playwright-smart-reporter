import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonExportData } from '../../src/generators/json-exporter';
import type { ReportData } from '../../src/report-data/schema';

const ROOT = path.resolve(__dirname, '../..');
let out: string;

describe('setMetadata through a real run', () => {
  beforeAll(() => {
    out = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-metadata-'));
    const run = spawnSync(process.execPath, [path.join(ROOT, 'node_modules/@playwright/test/cli.js'), 'test', `--config=${path.join(__dirname, 'playwright.config.ts')}`], {
      cwd: ROOT,
      env: { ...process.env, ACCEPTANCE_OUT: out, ACCEPTANCE_MATCH: 'metadata.fixtures.ts', ACCEPTANCE_OPTIONS: JSON.stringify({ exportJson: true, metadataColumns: ['team', 'build'] }) },
      encoding: 'utf8',
    });
    if (run.status !== 0) throw new Error(`${run.stdout}\n${run.stderr}`);
  }, 60_000);
  afterAll(() => fs.rmSync(out, { recursive: true, force: true }));

  const expected = {
    'sets metadata': { team: 'payments', build: 412, smoke: true },
    'sets metadata on each attempt': { attempt: 2 },
    'sets none': undefined,
  };

  it('puts every key of the final attempt in the JSON export', () => {
    const json: JsonExportData = JSON.parse(fs.readFileSync(path.join(out, 'smart-report-data.json'), 'utf8'));
    expect(Object.fromEntries(json.tests.map((t) => [t.title, t.metadata]))).toEqual(expected);
  });

  it('gives the report the values and the columns, and hides the raw attachment', () => {
    const html = fs.readFileSync(path.join(out, 'smart-report.html'), 'utf8');
    const start = html.indexOf('window.__SMART_DATA__=') + 'window.__SMART_DATA__='.length;
    const data: ReportData = JSON.parse(html.slice(start, html.indexOf(';</script>', start)));
    expect(data.config.metadataColumns).toEqual(['team', 'build']);
    expect(Object.fromEntries(data.tests.map((t) => [t.title, t.metadata]))).toEqual(expected);
    expect(data.tests.flatMap((t) => t.attachments?.custom ?? [])).toEqual([]);
  });
});
