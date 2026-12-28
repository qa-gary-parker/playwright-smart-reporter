import { describe, it, expect } from 'vitest';
import { failureError } from './error-stack';

describe('failureError', () => {
  const timeout = { message: '\u001b[31mTest timeout of 1500ms exceeded.\u001b[39m' };
  const at = (line: number) => ({ file: '/repo/pay.spec.ts', line, column: 3 });
  const click = {
    message: "Error: locator.click: Test timeout of 1500ms exceeded.\nCall log:\n\u001b[2m  - waiting for locator('#pay')\u001b[22m\n",
    stack: "Error: locator.click: Test timeout of 1500ms exceeded.\nCall log:\n\u001b[2m  - waiting for locator('#pay')\u001b[22m\n\n    at /repo/pay.spec.ts:4:3",
    location: at(4),
    snippet: '\u001b[31m>\u001b[39m 4 | click',
  };
  const clickText = "Error: locator.click: Test timeout of 1500ms exceeded.\nCall log:\n  - waiting for locator('#pay')\n\n    at /repo/pay.spec.ts:4:3";

  it('adds the action that the test timeout interrupted, with its location and snippet', () => {
    expect(failureError([timeout, click])).toEqual({ text: `Test timeout of 1500ms exceeded.\n${clickText}`, location: at(4), snippet: '> 4 | click' });
  });

  it('drops the stack of a hook timeout, so the stack is that of the action', () => {
    const hook = { message: '', stack: 'Test timeout of 1500ms exceeded while running "beforeEach" hook.\n    at /repo/pay.spec.ts:2:8', location: at(2) };
    expect(failureError([hook, click]).text).toBe(`Test timeout of 1500ms exceeded while running "beforeEach" hook.\n${clickText}`);
  });

  it('adds an interrupted assertion, which has a call log and no timeout text', () => {
    const assertion = { message: "Error: expect(locator).toBeVisible() failed\n\nCall log:\n  - waiting for locator('#pay')" };
    expect(failureError([timeout, assertion]).text).toBe(`Test timeout of 1500ms exceeded.\n${assertion.message}`);
  });

  it('does not add an error that is not the interrupted action', () => {
    expect(failureError([timeout, { message: 'Error: cleanup broke', location: at(9) }])).toEqual({ text: 'Test timeout of 1500ms exceeded.' });
  });

  it('does not add a second timeout that names no action', () => {
    const afterEach = { stack: 'Test timeout of 1500ms exceeded while running "afterEach" hook.\n    at /repo/pay.spec.ts:9:8', location: at(9) };
    expect(failureError([timeout, afterEach])).toEqual({ text: 'Test timeout of 1500ms exceeded.' });
    expect(failureError([timeout, afterEach, click]).text).toBe(`Test timeout of 1500ms exceeded.\n${clickText}`);
  });

  it('keeps only the first error when it is not a bare timeout', () => {
    expect(failureError([{ message: 'Error: first', location: at(1) }, click])).toEqual({ text: 'Error: first', location: at(1) });
  });
});
