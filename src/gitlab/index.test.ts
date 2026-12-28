import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as http from 'http';
import type { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';
import { runGitlabCommand } from './index';
import { COMMENT_MARKER } from '../github/pr-comment';
import { renderSummary } from '../github/summary';
import type { JsonExportData } from '../generators/json-exporter';

const PROJECT_DIR = '/builds/acme/shop';
const API = 'https://gitlab.example.test/api/v4';
const NOTES = `${API}/projects/31/merge_requests/7/notes`;
const page = (n: number): string => `${NOTES}?sort=asc&per_page=100&page=${n}`;
// No known token shape, so only the redaction of the GITLAB_TOKEN value can mask it
const TOKEN = 'Zq7vX2mK9pLwR4tY';

const data: JsonExportData = {
  metadata: { generatedAt: '2026-10-08T10:00:00.000Z', reporterVersion: '3.0.0', rootDir: `${PROJECT_DIR}/e2e` },
  summary: { total: 1, passed: 0, failed: 1, skipped: 0, flaky: 0, duration: 1200, passRate: 0 },
  tests: [{
    testId: 'a', title: 'checkout', file: 'cart.spec.ts', line: 3, column: 5, status: 'failed', outcome: 'unexpected', retry: 0, duration: 1200,
    error: 'Error: boom', errorLocation: { file: 'cart.spec.ts', line: 8, column: 11 },
  }],
};
const MARKDOWN = renderSummary(data, { reportUrl: 'https://example.test/report#/q/failures', workspace: PROJECT_DIR });
const NOTE_BODY = { body: `${COMMENT_MARKER}\n${MARKDOWN}` };

const MR_ENV = {
  CI_API_V4_URL: API,
  CI_PROJECT_ID: '31',
  CI_PROJECT_DIR: PROJECT_DIR,
  CI_MERGE_REQUEST_IID: '7',
  CI_MERGE_REQUEST_PROJECT_ID: '31',
  CI_MERGE_REQUEST_SOURCE_PROJECT_ID: '31',
  GITLAB_TOKEN: TOKEN,
};

type Reply = Response | Error;
const json = (body: unknown, headers: Record<string, string> = {}): Response => new Response(JSON.stringify(body), { status: 200, headers });
const status = (code: number): Response => new Response(JSON.stringify({ message: `${code}` }), { status: code });

describe('runGitlabCommand', () => {
  let dir: string;
  let logs: string[];
  let calls: { method: string; url: string; token: unknown; timed: boolean; contentType?: string; body?: unknown }[];

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gl-cmd-'));
    fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify(data));
    logs = [];
    calls = [];
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  function run(env: NodeJS.ProcessEnv, replies: Reply[] = [], reportUrl: string | null = 'https://example.test/report'): Promise<number> {
    const fetchStub = (async (url: string, init: RequestInit = {}) => {
      const headers = (init.headers ?? {}) as Record<string, string>;
      calls.push({
        method: init.method ?? 'GET',
        url,
        token: headers['PRIVATE-TOKEN'],
        timed: init.signal instanceof AbortSignal,
        ...(headers['Content-Type'] === undefined ? {} : { contentType: headers['Content-Type'] }),
        ...(init.body === undefined ? {} : { body: JSON.parse(String(init.body)) }),
      });
      const next = replies.shift();
      if (!next) throw new Error(`unexpected request: ${init.method ?? 'GET'} ${url}`);
      if (next instanceof Error) throw next;
      return next;
    }) as typeof fetch;
    return runGitlabCommand(
      { dataPath: path.join(dir, 'data.json'), reportUrl: reportUrl ?? undefined },
      { env, cwd: '/elsewhere', fetch: fetchStub, log: (l) => logs.push(l) },
    );
  }

  const get = (url: string) => ({ method: 'GET', url, token: TOKEN, timed: true });
  const write = (method: 'POST' | 'PUT', url: string) => ({ method, url, token: TOKEN, timed: true, contentType: 'application/json', body: NOTE_BODY });
  const failed = (reason: string) => [MARKDOWN, `Warning: Merge request comment failed: ${reason}`];

  it('creates a note when no note of the merge request carries the marker', async () => {
    const code = await run(MR_ENV, [json([{ id: 5, body: 'LGTM', author: { id: 9 } }]), status(201)]);

    expect(calls).toEqual([
      get(page(1)),
      write('POST', NOTES),
    ]);
    expect(logs).toEqual(['Merge request comment created on !7.']);
    expect(code).toBe(0);
  });

  it('updates the marked note of the token user, not a marked note of another user', async () => {
    const code = await run(MR_ENV, [
      json([
        { id: 11, body: `${COMMENT_MARKER}\nnot ours`, author: { id: 99 } },
        { id: 12, body: `${COMMENT_MARKER}\n## Playwright Smart Reporter\nold`, author: { id: 42 } },
      ]),
      json({ id: 42 }),
      json({ id: 12 }),
    ]);

    expect(calls).toEqual([
      get(page(1)),
      get(`${API}/user`),
      write('PUT', `${NOTES}/12`),
    ]);
    expect(logs).toEqual(['Merge request comment updated on !7.']);
    expect(code).toBe(0);
  });

  it('creates a note when the only marked note is from another user', async () => {
    const code = await run(MR_ENV, [json([{ id: 11, body: `${COMMENT_MARKER}\nnot ours`, author: { id: 99 } }]), json({ id: 42 }), status(201)]);

    expect(calls).toEqual([get(page(1)), get(`${API}/user`), write('POST', NOTES)]);
    expect(logs).toEqual(['Merge request comment created on !7.']);
    expect(code).toBe(0);
  });

  it('keeps the marked note of the first page when more pages follow', async () => {
    await run(MR_ENV, [
      json([{ id: 12, body: `${COMMENT_MARKER}\nold`, author: { id: 42 } }], { 'x-next-page': '2' }),
      json([{ id: 5, body: 'LGTM', author: { id: 9 } }], { 'x-next-page': '' }),
      json({ id: 42 }),
      json({ id: 12 }),
    ]);

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`GET ${page(1)}`, `GET ${page(2)}`, `GET ${API}/user`, `PUT ${NOTES}/12`]);
    expect(logs).toEqual(['Merge request comment updated on !7.']);
  });

  it('finds the marked note on the second page of notes', async () => {
    await run(MR_ENV, [
      json([{ id: 5, body: 'LGTM', author: { id: 9 } }], { 'x-next-page': '2' }),
      json([{ id: 12, body: `${COMMENT_MARKER}\nold`, author: { id: 42 } }], { 'x-next-page': '' }),
      json({ id: 42 }),
      json({ id: 12 }),
    ]);

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`GET ${page(1)}`, `GET ${page(2)}`, `GET ${API}/user`, `PUT ${NOTES}/12`]);
    expect(logs).toEqual(['Merge request comment updated on !7.']);
  });

  it('prints the summary to the job log when the pipeline has no merge request', async () => {
    const { CI_MERGE_REQUEST_IID: _iid, ...env } = MR_ENV;
    const code = await run(env);

    expect(calls).toEqual([]);
    expect(logs).toEqual([MARKDOWN, 'Merge request comment skipped: not a merge request pipeline (CI_MERGE_REQUEST_IID is not set).']);
    expect(code).toBe(0);
  });

  it('warns and prints the summary when GITLAB_TOKEN is not set', async () => {
    const { GITLAB_TOKEN: _token, ...env } = MR_ENV;
    const code = await run(env);

    expect(calls).toEqual([]);
    expect(logs).toEqual([
      MARKDOWN,
      'Warning: Merge request comment skipped: GITLAB_TOKEN is not set. Use a project access token with the api scope; CI_JOB_TOKEN cannot create notes.',
    ]);
    expect(code).toBe(0);
  });

  it('skips without a request when CI_API_V4_URL is not set', async () => {
    const { CI_API_V4_URL: _api, ...env } = MR_ENV;
    const code = await run(env);

    expect(calls).toEqual([]);
    expect(logs).toEqual([MARKDOWN, 'Merge request comment skipped: CI_API_V4_URL or CI_PROJECT_ID is not set.']);
    expect(code).toBe(0);
  });

  it('skips a pipeline that runs in a fork, which has no access to the token', async () => {
    const code = await run({ ...MR_ENV, CI_PROJECT_ID: '77', CI_MERGE_REQUEST_SOURCE_PROJECT_ID: '77' });

    expect(calls).toEqual([]);
    expect(logs).toEqual([MARKDOWN, 'Merge request comment skipped: the pipeline runs in a fork (project 77), which has no access to the token of project 31.']);
    expect(code).toBe(0);
  });

  it.each([
    [401, 'Warning: Merge request comment skipped: GitLab rejected GITLAB_TOKEN (HTTP 401). Check that the token is valid and not expired.'],
    [403, 'Warning: Merge request comment skipped: GITLAB_TOKEN cannot write notes on this merge request (HTTP 403). Use a project access token with the api scope; CI_JOB_TOKEN cannot create notes.'],
    [404, 'Warning: Merge request comment skipped: GitLab did not find the merge request (HTTP 404). GitLab also returns 404 when GITLAB_TOKEN has no access to the project. Use a project access token with the api scope; CI_JOB_TOKEN cannot create notes.'],
    [500, 'Warning: Merge request comment failed: GitLab returned HTTP 500'],
  ])('keeps the job green with a warning and the summary when GitLab returns HTTP %i', async (httpStatus, warning) => {
    const code = await run(MR_ENV, [json([]), status(httpStatus)]);

    expect(calls.map((c) => c.method)).toEqual(['GET', 'POST']);
    expect(logs).toEqual([MARKDOWN, warning]);
    expect(code).toBe(0);
  });

  it('writes no note when the request for the token user fails', async () => {
    const code = await run(MR_ENV, [json([{ id: 12, body: `${COMMENT_MARKER}\nold`, author: { id: 42 } }]), status(500)]);

    expect(calls).toEqual([get(page(1)), get(`${API}/user`)]);
    expect(logs).toEqual(failed('GitLab returned HTTP 500'));
    expect(code).toBe(0);
  });

  it('prints the summary and a warning when the update of the note fails', async () => {
    const code = await run(MR_ENV, [json([{ id: 12, body: `${COMMENT_MARKER}\nold`, author: { id: 42 } }]), json({ id: 42 }), status(500)]);

    expect(calls.map((c) => c.method)).toEqual(['GET', 'GET', 'PUT']);
    expect(logs).toEqual(failed('GitLab returned HTTP 500'));
    expect(code).toBe(0);
  });

  it('names the response when the notes are not a list', async () => {
    const code = await run(MR_ENV, [json({ message: 'maintenance' })]);

    expect(logs).toEqual(failed('GitLab returned a notes response that is not a list'));
    expect(code).toBe(0);
  });

  it.each([
    [new Error('getaddrinfo ENOTFOUND gitlab.example.test'), 'fetch failed: getaddrinfo ENOTFOUND gitlab.example.test'],
    [Object.assign(new Error(''), { code: 'ECONNREFUSED' }), 'fetch failed: ECONNREFUSED'],
  ])('adds the cause of a network error: %s', async (cause, reason) => {
    await run(MR_ENV, [Object.assign(new TypeError('fetch failed'), { cause })]);

    expect(logs).toEqual(failed(reason));
  });

  it('never prints the token, even when the transport error carries it', async () => {
    const code = await run(MR_ENV, [new Error(`connect ECONNREFUSED, sent PRIVATE-TOKEN ${TOKEN}`)]);

    expect(logs).toEqual(failed('connect ECONNREFUSED, sent PRIVATE-TOKEN [REDACTED]'));
    expect(code).toBe(0);
  });

  it('redacts a quoted secret that continues on the next line of the error', async () => {
    await run(MR_ENV, [new Error('request failed, password="hunter2\nhunter3"')]);

    expect(logs).toEqual(failed('request failed, password="[REDACTED]"'));
  });

  describe('against an HTTP server', () => {
    let server: http.Server;
    let seen: { method?: string; url?: string; token?: string | string[] }[];
    let api: string;

    beforeEach(async () => {
      seen = [];
      server = http.createServer((req, res) => {
        seen.push({ method: req.method, url: req.url, token: req.headers['private-token'] });
        if (req.method === 'POST') {
          res.writeHead(302, { Location: '/elsewhere' }).end();
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(req.url === '/elsewhere' ? '{}' : '[]');
        }
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterEach(() => new Promise((resolve) => server.close(resolve)));

    it('does not follow a redirect, which would send the token on and report a note that does not exist', async () => {
      const code = await runGitlabCommand(
        { dataPath: path.join(dir, 'data.json'), reportUrl: 'https://example.test/report' },
        { env: { ...MR_ENV, CI_API_V4_URL: api }, cwd: '/elsewhere', fetch, log: (l) => logs.push(l) },
      );

      expect(seen).toEqual([
        { method: 'GET', url: '/projects/31/merge_requests/7/notes?sort=asc&per_page=100&page=1', token: TOKEN },
        { method: 'POST', url: '/projects/31/merge_requests/7/notes', token: TOKEN },
      ]);
      expect(logs).toEqual(failed('fetch failed: unexpected redirect'));
      expect(code).toBe(0);
    });
  });

  it('links the pipeline when no report URL is given', async () => {
    await run({ ...MR_ENV, CI_PIPELINE_URL: 'https://gitlab.example.test/acme/shop/-/pipelines/900' }, [json([]), status(201)], null);

    const expected = renderSummary(data, { reportUrl: 'https://gitlab.example.test/acme/shop/-/pipelines/900', workspace: PROJECT_DIR });
    expect(calls[1].body).toEqual({ body: `${COMMENT_MARKER}\n${expected}` });
  });

  it('exits 1 without a request when the data file is missing', async () => {
    fs.rmSync(path.join(dir, 'data.json'));
    const code = await run(MR_ENV);

    expect(calls).toEqual([]);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatch(/^Error: Cannot read Smart Reporter data at .*data\.json: ENOENT.* Run the tests with exportJson: true\.$/);
    expect(code).toBe(1);
  });

  it('exits 1 when the data file is not a JSON export', async () => {
    fs.writeFileSync(path.join(dir, 'data.json'), '{"schemaVersion":1,"failures":[]}');
    const code = await run(MR_ENV);

    expect(logs).toEqual([`Error: ${path.join(dir, 'data.json')} is not a Smart Reporter JSON export (it has no tests and summary). Pass the file written by exportJson: true.`]);
    expect(code).toBe(1);
  });
});
