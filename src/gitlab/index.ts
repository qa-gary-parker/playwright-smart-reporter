import { createRedactor } from '../agent/redact';
import { linkToFailures, readExport } from '../github';
import { COMMENT_MARKER } from '../github/pr-comment';
import { renderSummary } from '../github/summary';

export interface GitlabCommandOptions {
  dataPath: string;
  reportUrl?: string;
}

export interface GitlabCommandDeps {
  env: NodeJS.ProcessEnv;
  cwd: string;
  fetch: typeof fetch;
  log: (line: string) => void;
}

const TIMEOUT_MS = 15_000;
const TOKEN_HELP = 'Use a project access token with the api scope; CI_JOB_TOKEN cannot create notes.';

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`GitLab returned HTTP ${status}`);
  }
}

interface Note {
  id: number;
  body?: string;
  author?: { id?: number };
}

/** Updates the note carrying COMMENT_MARKER, or creates it, so each merge request has one report note. */
async function upsertNote(api: string, notes: string, token: string, body: string, fetchFn: typeof fetch): Promise<'created' | 'updated'> {
  const request = async (url: string, method = 'GET', payload?: unknown): Promise<Response> => {
    const res = await fetchFn(url, {
      method,
      headers: { 'PRIVATE-TOKEN': token, ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: payload === undefined ? undefined : JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      // A followed redirect turns the POST into a GET and sends the token to the new host.
      redirect: 'error',
    });
    if (!res.ok) throw new HttpError(res.status);
    return res;
  };

  const marked: Note[] = [];
  for (let page = '1'; page; ) {
    // Oldest first, so duplicates always resolve to the same note.
    const res = await request(`${notes}?sort=asc&per_page=100&page=${page}`);
    const list: unknown = await res.json();
    if (!Array.isArray(list)) throw new Error('GitLab returned a notes response that is not a list');
    marked.push(...(list as Note[]).filter((n) => n.body?.startsWith(COMMENT_MARKER)));
    page = res.headers.get('x-next-page') ?? '';
  }
  // Only the note of the token's own user: another user can post a note with the marker.
  let existing: Note | undefined;
  if (marked.length > 0) {
    const me = await (await request(`${api}/user`)).json() as { id?: number };
    existing = marked.find((n) => n.author?.id === me.id);
  }

  const payload = { body: `${COMMENT_MARKER}\n${body}` };
  await (existing ? request(`${notes}/${existing.id}`, 'PUT', payload) : request(notes, 'POST', payload));
  return existing ? 'updated' : 'created';
}

// fetch reports every network error as "fetch failed"; the reason is in the cause.
function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const { cause } = err as { cause?: { message?: string; code?: string } };
  const detail = cause?.message || cause?.code;
  return detail ? `${err.message}: ${detail}` : err.message;
}

/**
 * Publishes a smart-report-data.json to GitLab as one merge request note.
 * Only an unreadable data file fails the command; every other problem prints the summary to the job log.
 */
export async function runGitlabCommand(opts: GitlabCommandOptions, deps: GitlabCommandDeps = {
  env: process.env,
  cwd: process.cwd(),
  fetch,
  log: (line) => console.log(line),
}): Promise<number> {
  const { env } = deps;
  // A transport error can carry the request headers, so no log line leaves without redaction.
  const redact = createRedactor(env).string;
  const log = (line: string): void => deps.log(redact(line));
  const data = readExport(opts.dataPath);
  if (typeof data === 'string') {
    log(`Error: ${data}`);
    return 1;
  }

  const markdown = renderSummary(data, {
    reportUrl: linkToFailures(opts.reportUrl, data) || env.CI_PIPELINE_URL,
    workspace: env.CI_PROJECT_DIR || deps.cwd,
  });
  const fallback = (line: string): number => {
    log(markdown);
    log(line);
    return 0;
  };

  const { CI_API_V4_URL: api, CI_PROJECT_ID: project, CI_MERGE_REQUEST_IID: iid, CI_MERGE_REQUEST_PROJECT_ID: target, GITLAB_TOKEN: token } = env;
  if (!iid) return fallback('Merge request comment skipped: not a merge request pipeline (CI_MERGE_REQUEST_IID is not set).');
  if (!api || !project) return fallback('Merge request comment skipped: CI_API_V4_URL or CI_PROJECT_ID is not set.');
  if (target && target !== project) {
    return fallback(`Merge request comment skipped: the pipeline runs in a fork (project ${project}), which has no access to the token of project ${target}.`);
  }
  if (!token) return fallback(`Warning: Merge request comment skipped: GITLAB_TOKEN is not set. ${TOKEN_HELP}`);

  try {
    const outcome = await upsertNote(api, `${api}/projects/${project}/merge_requests/${iid}/notes`, token, markdown, deps.fetch);
    log(`Merge request comment ${outcome} on !${iid}.`);
    return 0;
  } catch (err) {
    const status = err instanceof HttpError ? err.status : undefined;
    if (status === 401) return fallback('Warning: Merge request comment skipped: GitLab rejected GITLAB_TOKEN (HTTP 401). Check that the token is valid and not expired.');
    if (status === 403) return fallback(`Warning: Merge request comment skipped: GITLAB_TOKEN cannot write notes on this merge request (HTTP 403). ${TOKEN_HELP}`);
    if (status === 404) return fallback(`Warning: Merge request comment skipped: GitLab did not find the merge request (HTTP 404). GitLab also returns 404 when GITLAB_TOKEN has no access to the project. ${TOKEN_HELP}`);
    // Redaction comes first: a quoted secret cut at the line break has no rule that matches it.
    return fallback(`Warning: Merge request comment failed: ${redact(describeError(err)).split('\n')[0]}`);
  }
}
