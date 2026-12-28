import type { TestError } from '@playwright/test/reporter';
import { fileURLToPath } from 'url';
import { stripAnsiCodes } from './sanitizers';

export interface StackFrame {
  file: string;
  line: number;
  column: number;
}

const FRAME_IN_PARENS = /\((.+):(\d+):(\d+)\)$/;
const BARE_FRAME = /^(.+):(\d+):(\d+)$/;

function parseFrame(line: string): StackFrame | undefined {
  const trimmed = line.trim();
  if (!trimmed.startsWith('at ')) return undefined;
  const rest = trimmed.slice(3).replace(/^async /, '');
  const m = FRAME_IN_PARENS.exec(rest) ?? BARE_FRAME.exec(rest);
  if (!m) return undefined;
  let file = m[1];
  if (file.startsWith('node:') || file.startsWith('<')) return undefined;
  if (file.startsWith('file://')) {
    try {
      file = fileURLToPath(file);
    } catch {
      return undefined;
    }
  }
  return { file, line: Number(m[2]), column: Number(m[3]) };
}

/** Splits a V8-style error string (message followed by `    at ...` frames) into its message and parsed frames. */
export function parseError(error: string): { message: string; frames: StackFrame[] } {
  const lines = error.split(/\r?\n/);
  const firstFrame = lines.findIndex((l) => parseFrame(l) !== undefined);
  const messageLines = firstFrame === -1 ? lines : lines.slice(0, firstFrame);
  const frames = firstFrame === -1
    ? []
    : lines.slice(firstFrame).map(parseFrame).filter((f): f is StackFrame => f !== undefined);
  return { message: messageLines.join('\n').trim(), frames };
}

const BARE_TIMEOUT = /^(?:Test timeout of \d+ms exceeded(?: while .+)?\.|Tearing down ".+" exceeded the test timeout of \d+ms\.|".+" (?:hook|modifier) timeout of \d+ms exceeded\.|Fixture ".+" timeout of \d+ms exceeded during \w+\.|Worker teardown timeout of \d+ms exceeded(?: while .+)?\.)$/;
const INTERRUPTED_ACTION = /Test timeout of \d+ms exceeded|^\s*Call log:/m;

/** True for a timeout of the Playwright runner that does not name the action it interrupted. */
export function isBareTimeout(error: string): boolean {
  return BARE_TIMEOUT.test(parseError(error).message);
}

/** The first error of a failed attempt. A bare timeout also gets the error of the action it interrupted, which Playwright reports after it. */
export function failureError(errors: TestError[]): { text: string; location?: TestError['location']; snippet?: string } {
  const text = (e: TestError) => stripAnsiCodes(e.stack || e.message || 'Unknown error');
  const [first, ...rest] = errors;
  const action = isBareTimeout(text(first)) ? rest.find((e) => INTERRUPTED_ACTION.test(text(e)) && !isBareTimeout(text(e))) : undefined;
  const { location, snippet } = action ?? first;
  return {
    text: action ? `${parseError(text(first)).message}\n${text(action)}` : text(first),
    ...(location && { location }),
    ...(snippet && { snippet: stripAnsiCodes(snippet) }),
  };
}
