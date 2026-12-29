import { defineConfig } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

// Driven by the *.acceptance.ts files: ACCEPTANCE_OUT is the output folder, ACCEPTANCE_OPTIONS the reporter
// options as JSON and ACCEPTANCE_MATCH the fixture file, so one config serves every scenario.
// Fixtures are not named *.spec.ts so the demo configs skip them.
// ACCEPTANCE_PROJECTS names the projects, comma-separated. Without it the run has one unnamed project.
// ACCEPTANCE_BLOB adds a blob report in that folder, for merge-reports.
const out = process.env.ACCEPTANCE_OUT ?? path.join(__dirname, 'out');
const options = JSON.parse(process.env.ACCEPTANCE_OPTIONS ?? '{}');
const projects = process.env.ACCEPTANCE_PROJECTS ? process.env.ACCEPTANCE_PROJECTS.split(',').map((name) => ({ name })) : undefined;
const historyFile = options.historyFile ?? path.join(out, 'test-history.json');
// ACCEPTANCE_ON_END names a file. The onEnd hook writes what it got there, then throws with ACCEPTANCE_ON_END_THROW.
// With ACCEPTANCE_ON_END_UNREF it first waits on a timer that does not keep Node alive.
const onEnd = async (data: { tests: { title: string }[] }, info: { reportPath?: string; files: string[]; gate?: { passed: boolean } }) => {
  if (process.env.ACCEPTANCE_ON_END_UNREF) await new Promise((resolve) => setTimeout(resolve, 200).unref());
  fs.writeFileSync(process.env.ACCEPTANCE_ON_END!, JSON.stringify({
    tests: data.tests.map((t) => t.title),
    reportPath: info.reportPath,
    gate: info.gate?.passed,
    files: info.files.map((f) => [path.relative(out, f), fs.existsSync(f)]).sort(),
    historyWritten: fs.existsSync(historyFile),
  }));
  if (process.env.ACCEPTANCE_ON_END_THROW) throw new Error('hook broke');
};

// ACCEPTANCE_ON_DATA_UNREF: onData waits on a timer that does not keep Node alive, then edits the first title.
const onData = async (data: { tests: { title: string }[] }) => {
  await new Promise((resolve) => setTimeout(resolve, 200).unref());
  data.tests[0].title = 'edited';
};

export default defineConfig({
  ...(projects ? { projects } : {}),
  testDir: __dirname,
  testMatch: process.env.ACCEPTANCE_MATCH ?? 'suite.fixtures.ts',
  outputDir: path.join(out, 'test-results'),
  // One baseline for every platform and project
  snapshotPathTemplate: '{testDir}/{testFileName}-snapshots/{arg}{ext}',
  retries: 1,
  workers: 1,
  reporter: [
    // ACCEPTANCE_WITHOUT_TAGS runs the smart reporter as on Playwright before 1.42, with no test.tags.
    ...(process.env.ACCEPTANCE_WITHOUT_TAGS ? [[path.join(__dirname, 'without-tags.reporter.ts')] as const] : []),
    ...(process.env.ACCEPTANCE_BLOB ? [['blob', { outputDir: process.env.ACCEPTANCE_BLOB }] as const] : []),
    [path.join(__dirname, '../../dist/smart-reporter.js'), {
      outputFile: path.join(out, 'smart-report.html'),
      historyFile,
      ...options,
      ...(process.env.ACCEPTANCE_ON_END ? { onEnd } : {}),
      ...(process.env.ACCEPTANCE_ON_DATA_UNREF ? { onData } : {}),
    }],
    // Playwright's own counts, the oracle the reporter's numbers are checked against.
    ['json', { outputFile: path.join(out, 'pw.json') }],
    // Playwright's own JUnit file, the oracle for the JUnit export's grouping and names.
    ['junit', { outputFile: path.join(out, 'pw-junit.xml'), includeProjectInTestName: true }],
  ],
});
