import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'events';
import { spawn } from 'child_process';
import { AIAnalyzer } from './ai-analyzer';
import type { TestResultData, FailureCluster, SuiteStats } from '../types';

vi.mock('child_process', () => ({ spawn: vi.fn() }));
const mockSpawn = vi.mocked(spawn);

function makeFakeChild() {
  const child = new EventEmitter() as any;
  child.stdout = new EventEmitter();
  child.stdout.setEncoding = vi.fn();
  child.stderr = new EventEmitter();
  child.stderr.setEncoding = vi.fn();
  child.stdin = new EventEmitter();
  child.stdin.write = vi.fn();
  child.stdin.end = vi.fn();
  child.kill = vi.fn();
  return child;
}

function createTestResult(overrides: Partial<TestResultData> = {}): TestResultData {
  return {
    testId: 'test-1',
    title: 'Test 1',
    file: 'test.spec.ts',
    status: 'passed',
    duration: 1000,
    retry: 0,
    steps: [],
    history: [],
    ...overrides,
  };
}

function createFailureCluster(overrides: Partial<FailureCluster> = {}): FailureCluster {
  return {
    id: 'cluster-1',
    errorType: 'Timeout Error',
    count: 1,
    tests: [createTestResult({ status: 'failed', error: 'TimeoutError: Waiting for selector' })],
    ...overrides,
  };
}

function createSuiteStats(overrides: Partial<SuiteStats> = {}): SuiteStats {
  return {
    total: 10,
    passed: 9,
    failed: 1,
    skipped: 0,
    flaky: 0,
    slow: 0,
    needsRetry: 0,
    passRate: 90,
    averageStability: 85,
    ...overrides,
  };
}

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

function mockAnthropicResponse(suggestion: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ content: [{ type: 'text', text: suggestion }] }),
  };
}

function mockOpenAIResponse(suggestion: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content: suggestion } }] }),
  };
}

function mockGeminiResponse(suggestion: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ candidates: [{ content: { parts: [{ text: suggestion }] }, role: 'model' }] }),
  };
}

function clearAiKeys() {
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
  delete process.env.OLLAMA_HOST;
  delete process.env.OLLAMA_MODEL;
}

describe('AIAnalyzer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearAiKeys();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    mockSpawn.mockReset();
    mockFetch.mockReset();
  });

  describe('isAvailable', () => {
    it('returns true with ANTHROPIC_API_KEY set', () => {
      vi.stubEnv('ANTHROPIC_API_KEY', 'key-123');
      expect(new AIAnalyzer().isAvailable()).toBe(true);
    });

    it('returns true with OPENAI_API_KEY set', () => {
      vi.stubEnv('OPENAI_API_KEY', 'key-123');
      expect(new AIAnalyzer().isAvailable()).toBe(true);
    });

    it('returns true with GEMINI_API_KEY set', () => {
      vi.stubEnv('GEMINI_API_KEY', 'key-123');
      expect(new AIAnalyzer().isAvailable()).toBe(true);
    });

    it('returns true with CLAUDE_CODE_OAUTH_TOKEN set', () => {
      vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'oauth-123');
      expect(new AIAnalyzer().isAvailable()).toBe(true);
    });

    it('returns false with no API keys set', () => {
      expect(new AIAnalyzer().isAvailable()).toBe(false);
    });
  });

  describe('Claude Code CLI provider (issue #40)', () => {
    it('spawns the claude CLI and pipes the prompt via stdin', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'oauth-123');

      const child = makeFakeChild();
      mockSpawn.mockImplementationOnce(() => {
        queueMicrotask(() => {
          child.stdout.emit('data', 'CLI suggestion');
          child.emit('close', 0);
        });
        return child;
      });

      const analyzer = new AIAnalyzer();
      const results = [createTestResult({ status: 'failed', error: 'Element not found' })];

      await analyzer.analyzeFailed(results);

      expect(mockSpawn).toHaveBeenCalledWith(
        'claude',
        expect.arrayContaining(['-p', '--output-format', 'text']),
        expect.anything()
      );
      expect(child.stdin.write).toHaveBeenCalledWith(expect.stringContaining('Element not found'));
      expect(child.stdin.end).toHaveBeenCalled();
      expect(results[0].aiSuggestion).toBe('CLI suggestion');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('prefers an API key over the CLI when both are set', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.stubEnv('ANTHROPIC_API_KEY', 'api-key');
      vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'oauth-123');
      mockFetch.mockResolvedValueOnce(mockAnthropicResponse('API suggestion'));

      const analyzer = new AIAnalyzer();
      const results = [createTestResult({ status: 'failed', error: 'Error' })];

      await analyzer.analyzeFailed(results);

      expect(mockSpawn).not.toHaveBeenCalled();
      expect(results[0].aiSuggestion).toBe('API suggestion');
    });

    it('reports a helpful error when the claude binary is missing', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'oauth-123');

      const child = makeFakeChild();
      mockSpawn.mockImplementationOnce(() => {
        queueMicrotask(() => {
          const err = new Error('spawn claude ENOENT') as NodeJS.ErrnoException;
          err.code = 'ENOENT';
          child.emit('error', err);
        });
        return child;
      });

      const analyzer = new AIAnalyzer();
      const results = [createTestResult({ status: 'failed', error: 'Error' })];

      await analyzer.analyzeFailed(results);

      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Failed to get AI suggestion'),
        expect.objectContaining({ message: expect.stringContaining('not found on PATH') })
      );
      expect(results[0].aiSuggestion).toBeUndefined();

      consoleSpy.mockRestore();
    });

    it('reroutes an OAuth token found in ANTHROPIC_API_KEY to the CLI', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-oat01-abc123');

      const child = makeFakeChild();
      mockSpawn.mockImplementationOnce(() => {
        queueMicrotask(() => {
          child.stdout.emit('data', 'CLI suggestion');
          child.emit('close', 0);
        });
        return child;
      });

      const analyzer = new AIAnalyzer();
      const results = [createTestResult({ status: 'failed', error: 'Error' })];

      await analyzer.analyzeFailed(results);

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('OAuth token'));
      expect(mockFetch).not.toHaveBeenCalled();
      expect(mockSpawn).toHaveBeenCalledTimes(1);
      const spawnEnv = mockSpawn.mock.calls[0][2] as { env: Record<string, string> };
      expect(spawnEnv.env.CLAUDE_CODE_OAUTH_TOKEN).toBe('sk-ant-oat01-abc123');
      expect(results[0].aiSuggestion).toBe('CLI suggestion');

      warnSpy.mockRestore();
    });

    it('stops spawning after the binary is reported missing', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'oauth-123');

      mockSpawn.mockImplementation(() => {
        const child = makeFakeChild();
        queueMicrotask(() => {
          const err = new Error('spawn claude ENOENT') as NodeJS.ErrnoException;
          err.code = 'ENOENT';
          child.emit('error', err);
        });
        return child;
      });

      const analyzer = new AIAnalyzer();
      const results = [
        createTestResult({ testId: 'test-1', status: 'failed', error: 'Error 1' }),
        createTestResult({ testId: 'test-2', status: 'failed', error: 'Error 2' }),
        createTestResult({ testId: 'test-3', status: 'failed', error: 'Error 3' }),
        createTestResult({ testId: 'test-4', status: 'failed', error: 'Error 4' }),
      ];

      await analyzer.analyzeFailed(results);

      // batch 1 spawns all 3 before the first ENOENT lands; batch 2 must not spawn
      expect(mockSpawn).toHaveBeenCalledTimes(3);
      const notFound = 'CLAUDE_CODE_OAUTH_TOKEN is set but the "claude" CLI was not found on PATH. Install Claude Code (https://claude.com/claude-code) or use an API key instead.';
      expect(consoleSpy.mock.calls.map(([, err]) => err.message)).toEqual([
        notFound, notFound, notFound,
        'Claude CLI unavailable (previous call failed to find the binary)',
      ]);
      expect(results.map(r => r.aiSuggestion)).toEqual([undefined, undefined, undefined, undefined]);

      consoleSpy.mockRestore();
    });

    it('kills the CLI and rejects when it exceeds the timeout', async () => {
      vi.useFakeTimers();
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'oauth-123');

      const child = makeFakeChild(); // never emits 'close'
      mockSpawn.mockImplementationOnce(() => child);

      const analyzer = new AIAnalyzer();
      const results = [createTestResult({ status: 'failed', error: 'Error' })];

      const pending = analyzer.analyzeFailed(results);
      await vi.advanceTimersByTimeAsync(60_000);
      await pending;

      expect(child.kill).toHaveBeenCalled();
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Failed to get AI suggestion'),
        expect.objectContaining({ message: expect.stringContaining('timed out') })
      );
      expect(results[0].aiSuggestion).toBeUndefined();

      consoleSpy.mockRestore();
      vi.useRealTimers();
    });

    it('rejects when the CLI exits non-zero', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'oauth-123');

      const child = makeFakeChild();
      mockSpawn.mockImplementationOnce(() => {
        queueMicrotask(() => {
          child.stderr.emit('data', 'not logged in');
          child.emit('close', 1);
        });
        return child;
      });

      const analyzer = new AIAnalyzer();
      const results = [createTestResult({ status: 'failed', error: 'Error' })];

      await analyzer.analyzeFailed(results);

      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Failed to get AI suggestion'),
        expect.objectContaining({ message: expect.stringContaining('exited with code 1') })
      );
      expect(results[0].aiSuggestion).toBeUndefined();

      consoleSpy.mockRestore();
    });
  });

  describe('analyzeFailed', () => {
    it('skips analysis when no failed tests', async () => {
      vi.stubEnv('ANTHROPIC_API_KEY', 'key-123');
      const analyzer = new AIAnalyzer();
      const results = [
        createTestResult({ status: 'passed' }),
        createTestResult({ status: 'skipped' }),
      ];

      await analyzer.analyzeFailed(results);

      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('logs a tip and skips when no API keys are set', async () => {
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      const analyzer = new AIAnalyzer();
      const results = [createTestResult({ status: 'failed', error: 'Test failed' })];

      await analyzer.analyzeFailed(results);

      const logCalls = logSpy.mock.calls.map(c => String(c[0]));
      expect(logCalls.some(m => m.includes('ANTHROPIC_API_KEY'))).toBe(true);
      expect(mockFetch).not.toHaveBeenCalled();

      logSpy.mockRestore();
    });

    it('calls Anthropic API with correct URL, auth headers, and body', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.stubEnv('ANTHROPIC_API_KEY', 'my-key');
      mockFetch.mockResolvedValueOnce(mockAnthropicResponse('Check your selector syntax'));

      const analyzer = new AIAnalyzer();
      const results = [
        createTestResult({ testId: 'test-1', status: 'failed', error: 'Element not found' }),
      ];

      await analyzer.analyzeFailed(results);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.anthropic.com/v1/messages',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
            'x-api-key': 'my-key',
            'anthropic-version': '2023-06-01',
          }),
        })
      );

      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.model).toBe('claude-haiku-4-5');
      expect(body.messages[0].content).toContain('Element not found');
      expect(results[0].aiSuggestion).toBe('Check your selector syntax');
    });

    it('falls back to OpenAI when only OPENAI_API_KEY is set', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.stubEnv('OPENAI_API_KEY', 'openai-key');
      mockFetch.mockResolvedValueOnce(mockOpenAIResponse('OpenAI suggestion'));

      const analyzer = new AIAnalyzer();
      const results = [createTestResult({ status: 'failed', error: 'Error' })];

      await analyzer.analyzeFailed(results);

      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.openai.com/v1/chat/completions',
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: 'Bearer openai-key' }),
        })
      );
      expect(results[0].aiSuggestion).toBe('OpenAI suggestion');
    });

    it('falls back to Gemini when only GEMINI_API_KEY is set', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.stubEnv('GEMINI_API_KEY', 'gemini-key');
      mockFetch.mockResolvedValueOnce(mockGeminiResponse('Gemini suggestion'));

      const analyzer = new AIAnalyzer();
      const results = [createTestResult({ status: 'failed', error: 'Error' })];

      await analyzer.analyzeFailed(results);

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('generativelanguage.googleapis.com'),
        expect.objectContaining({
          headers: expect.objectContaining({ 'x-goog-api-key': 'gemini-key' }),
        })
      );
      expect(results[0].aiSuggestion).toBe('Gemini suggestion');
    });

    it('prefers Anthropic when multiple keys are set', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.stubEnv('ANTHROPIC_API_KEY', 'anthropic-key');
      vi.stubEnv('OPENAI_API_KEY', 'openai-key');
      mockFetch.mockResolvedValueOnce(mockAnthropicResponse('suggestion'));

      const analyzer = new AIAnalyzer();
      await analyzer.analyzeFailed([createTestResult({ status: 'failed', error: 'Error' })]);

      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.anthropic.com/v1/messages',
        expect.anything()
      );
    });

    it('processes in batches of 3 concurrent requests', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.stubEnv('ANTHROPIC_API_KEY', 'key');
      let inFlight = 0;
      const inFlightAtStart: number[] = [];
      mockFetch.mockImplementation(async () => {
        const call = inFlightAtStart.push(++inFlight) - 1;
        await new Promise(resolve => setTimeout(resolve, 5));
        inFlight--;
        return mockAnthropicResponse(`suggestion-${call}`);
      });

      const analyzer = new AIAnalyzer();
      const results = Array.from({ length: 7 }, (_, i) =>
        createTestResult({ testId: `test-${i}`, status: 'failed', error: `Error ${i}` })
      );

      await analyzer.analyzeFailed(results);

      expect(inFlightAtStart).toEqual([1, 2, 3, 1, 2, 3, 1]);
      expect(results.map(r => r.aiSuggestion)).toEqual(results.map((_, i) => `suggestion-${i}`));
    });

    it('handles API error gracefully', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.stubEnv('ANTHROPIC_API_KEY', 'bad-key');

      mockFetch.mockResolvedValueOnce({ ok: false, status: 401 });

      const analyzer = new AIAnalyzer();
      const results = [createTestResult({ status: 'failed', error: 'Error' })];

      await analyzer.analyzeFailed(results);

      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Failed to get AI suggestion'),
        expect.objectContaining({ message: expect.stringContaining('CLAUDE_CODE_OAUTH_TOKEN') })
      );
      expect(results[0].aiSuggestion).toBeUndefined();

      consoleSpy.mockRestore();
    });

    it('handles generic server error gracefully', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.stubEnv('ANTHROPIC_API_KEY', 'key');

      mockFetch.mockResolvedValueOnce({ ok: false, status: 500 });

      const analyzer = new AIAnalyzer();
      const results = [createTestResult({ status: 'failed', error: 'Error' })];

      await analyzer.analyzeFailed(results);

      expect(consoleSpy.mock.calls.map(([message, err]) => [message, err.message])).toEqual([
        ['Failed to get AI suggestion for "Test 1":', 'Anthropic API error: 500'],
      ]);
      expect(results[0].aiSuggestion).toBeUndefined();

      consoleSpy.mockRestore();
    });

    it('uses custom aiPrompt if provided', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.stubEnv('ANTHROPIC_API_KEY', 'key');
      mockFetch.mockResolvedValueOnce(mockAnthropicResponse('Custom suggestion'));

      const analyzer = new AIAnalyzer();
      const customPrompt = 'Custom prompt for analysis';
      const results = [
        createTestResult({ status: 'failed', error: 'Error', aiPrompt: customPrompt }),
      ];

      await analyzer.analyzeFailed(results);

      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.messages[0].content).toBe(customPrompt);
    });

    it('builds a prompt when aiPrompt is empty', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.stubEnv('ANTHROPIC_API_KEY', 'key');
      mockFetch.mockResolvedValueOnce(mockAnthropicResponse('Suggestion'));

      await new AIAnalyzer().analyzeFailed([createTestResult({ title: 'pays by card', status: 'failed', error: 'Error: declined', aiPrompt: '' })]);

      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.messages[0].content).toContain('pays by card');
      expect(body.messages[0].content).toContain('Error: declined');
    });

    it('analyzes timedOut tests', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.stubEnv('ANTHROPIC_API_KEY', 'key');
      mockFetch.mockResolvedValueOnce(mockAnthropicResponse('Test suggestion'));

      const analyzer = new AIAnalyzer();
      const results = [createTestResult({ status: 'timedOut', error: 'Test timed out' })];

      await analyzer.analyzeFailed(results);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(results[0].aiSuggestion).toBe('Test suggestion');
    });
  });

  describe('analyzeFailed with clusters', () => {
    async function promptFor(cluster: FailureCluster) {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.stubEnv('ANTHROPIC_API_KEY', 'key');
      mockFetch.mockResolvedValueOnce(mockAnthropicResponse('Cluster suggestion'));
      await new AIAnalyzer().analyzeFailed(cluster.tests, [cluster]);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      return JSON.parse(mockFetch.mock.calls[0][1].body).messages[0].content;
    }
    const failures = (count: number) =>
      Array.from({ length: count }, (_, i) => createTestResult({ title: `test ${i + 1}`, status: 'failed', error: 'Error', aiPrompt: `prompt ${i + 1}` }));

    it('sends the prompt of the test unchanged for a cluster of one', async () => {
      expect(await promptFor(createFailureCluster({ tests: failures(1) }))).toBe('prompt 1');
    });

    it('sends the prompt of the first test and names up to five of the others', async () => {
      expect(await promptFor(createFailureCluster({ count: 8, tests: failures(8) }))).toBe(`prompt 1

# Other tests with the same failure

7 more test(s) failed the same way. Give one answer that covers all of them.

- test 2
- test 3
- test 4
- test 5
- test 6
- ... and 2 more`);
    });
  });

  describe('analyzeSuiteHealth', () => {
    it('returns undefined when no API keys are set', async () => {
      const analyzer = new AIAnalyzer();
      const stats = createSuiteStats();

      const result = await analyzer.analyzeSuiteHealth([], stats, [], []);

      expect(result).toBeUndefined();
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('builds suite-health prompt and returns summary', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.stubEnv('ANTHROPIC_API_KEY', 'key');
      mockFetch.mockResolvedValueOnce(mockAnthropicResponse('Your suite has 3 recurring failures in auth flows.'));

      const analyzer = new AIAnalyzer();
      const stats = createSuiteStats({ failed: 3, passRate: 70 });
      const clusters = [createFailureCluster({ count: 3, errorType: 'Authentication Error' })];
      const flakyResults = [createTestResult({ flakinessScore: 0.5, flakinessStatus: 'flaky' })];

      const result = await analyzer.analyzeSuiteHealth(flakyResults, stats, clusters, []);

      expect(result).toBe('Your suite has 3 recurring failures in auth flows.');
      expect(mockFetch).toHaveBeenCalledTimes(1);
      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.messages[0].content).toContain('Pass Rate: 70%');
      expect(body.messages[0].content).toContain('Authentication Error');
    });

    it('includes history trend in prompt when summaries available', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.stubEnv('ANTHROPIC_API_KEY', 'key');
      mockFetch.mockResolvedValueOnce(mockAnthropicResponse('Health summary'));

      const analyzer = new AIAnalyzer();
      const stats = createSuiteStats({ passRate: 85 });
      const historySummaries = [
        { runId: 'r1', timestamp: '2025-01-01', total: 10, passed: 9, failed: 1, skipped: 0, flaky: 0, slow: 0, duration: 1000, passRate: 90 },
        { runId: 'r2', timestamp: '2025-01-02', total: 10, passed: 8, failed: 2, skipped: 0, flaky: 0, slow: 0, duration: 1000, passRate: 80 },
      ];

      await analyzer.analyzeSuiteHealth([], stats, [], historySummaries);

      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.messages[0].content).toContain('90%');
      expect(body.messages[0].content).toContain('80%');
      expect(body.messages[0].content).toContain('85% (current)');
    });

    it('returns undefined on API error', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.stubEnv('ANTHROPIC_API_KEY', 'key');
      mockFetch.mockResolvedValueOnce({ ok: false, status: 500 });

      const analyzer = new AIAnalyzer();
      const stats = createSuiteStats();

      const result = await analyzer.analyzeSuiteHealth([], stats, [], []);

      expect(result).toBeUndefined();
    });
  });

  describe('prompt redaction (issue #56)', () => {
    const ENV = { OPENAI_API_KEY: 'openai-key', MY_TOKEN: 'tokenvalue-12345678' };
    const LEAKY_ERROR = 'Error: api_key=abcd1234efgh tokenvalue-12345678';
    const sentPrompt = () => JSON.parse(mockFetch.mock.calls[0][1].body).messages[0].content;

    it('redacts the failure prompt before it is sent', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      mockFetch.mockResolvedValueOnce(mockOpenAIResponse('suggestion'));

      await new AIAnalyzer(undefined, ENV).analyzeFailed([createTestResult({ status: 'failed', error: LEAKY_ERROR })]);

      expect(sentPrompt()).toBe(`Analyze this Playwright test failure and suggest a fix. Be concise (2-3 sentences max).

Test: Test 1
File: test.spec.ts
Error:
Error: api_key=[REDACTED] [REDACTED]

Provide a brief, actionable suggestion to fix this failure.`);
    });

    it('redacts the test names added to the prompt of a cluster', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      mockFetch.mockResolvedValueOnce(mockOpenAIResponse('suggestion'));

      const tests = [
        createTestResult({ status: 'failed', aiPrompt: 'prompt' }),
        createTestResult({ status: 'failed', title: `logs in with ${LEAKY_ERROR}` }),
      ];
      await new AIAnalyzer(undefined, ENV).analyzeFailed(tests, [createFailureCluster({ count: 2, tests })]);

      expect(sentPrompt()).toBe(`prompt

# Other tests with the same failure

1 more test(s) failed the same way. Give one answer that covers all of them.

- logs in with Error: api_key=[REDACTED] [REDACTED]`);
    });

    it('redacts the aiPrompt piped to the Claude CLI', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const child = makeFakeChild();
      mockSpawn.mockImplementationOnce(() => {
        queueMicrotask(() => child.emit('close', 0));
        return child;
      });

      await new AIAnalyzer(undefined, { CLAUDE_CODE_OAUTH_TOKEN: 'oauth-123', MY_TOKEN: 'tokenvalue-12345678' }).analyzeFailed([
        createTestResult({ status: 'failed', aiPrompt: '# Error details\n\nlogin password=hunter2 failed with tokenvalue-12345678' }),
      ]);

      expect(child.stdin.write.mock.calls).toEqual([['# Error details\n\nlogin password=[REDACTED] failed with [REDACTED]']]);
    });
  });

  describe('generateRecommendations', () => {
    it('recommends fixing consistently failing tests separately from flaky ones', () => {
      const analyzer = new AIAnalyzer();
      const results = [
        createTestResult({ testId: 'broken-1', flakinessScore: 1, flakinessStatus: 'failing', outcome: 'unexpected' }),
        createTestResult({ testId: 'failed-twice', flakinessScore: 1, flakinessStatus: 'insufficient-history', flakinessRuns: 2, outcome: 'unexpected' }),
        createTestResult({ testId: 'flaky-1', flakinessScore: 0.5, flakinessStatus: 'flaky' }),
        // Broken for 5 runs, then fixed: a high failure rate, but not flaky
        createTestResult({ testId: 'fixed-1', flakinessScore: 0.45, flakinessStatus: 'stable' }),
      ];
      const stats = createSuiteStats();

      const recommendations = analyzer.generateRecommendations(results, stats);

      const failingRec = recommendations.find(r => r.title === 'Fix Consistently Failing Tests');
      const flakyRec = recommendations.find(r => r.title === 'Fix Flaky Tests');
      expect(failingRec?.affectedTests).toEqual(['broken-1']);
      expect(flakyRec?.affectedTests).toEqual(['flaky-1']);
    });

    it('generates flakiness recommendations for flaky tests', () => {
      const analyzer = new AIAnalyzer();
      const results = [
        createTestResult({ testId: 'test-1', flakinessScore: 0.5, flakinessStatus: 'flaky' }),
        createTestResult({ testId: 'test-2', flakinessScore: 0.8, flakinessStatus: 'flaky' }),
      ];
      const stats = createSuiteStats();

      const recommendations = analyzer.generateRecommendations(results, stats);

      const flakinessRec = recommendations.find(r => r.type === 'flakiness');
      expect(flakinessRec).toBeDefined();
      expect(flakinessRec?.affectedTests).toContain('test-1');
      expect(flakinessRec?.affectedTests).toContain('test-2');
      expect(flakinessRec?.icon).toBe('🔴');
    });

    it('does not generate flakiness recommendations for stable tests', () => {
      const analyzer = new AIAnalyzer();
      const results = [
        createTestResult({ flakinessScore: 0.1, flakinessStatus: 'stable' }),
        createTestResult({ flakinessScore: 0.2, flakinessStatus: 'unstable' }),
      ];
      const stats = createSuiteStats();

      const recommendations = analyzer.generateRecommendations(results, stats);

      const flakinessRec = recommendations.find(r => r.type === 'flakiness');
      expect(flakinessRec).toBeUndefined();
    });

    it('generates retry recommendations for tests needing attention', () => {
      const analyzer = new AIAnalyzer();
      const results = [
        createTestResult({
          testId: 'test-1',
          retryInfo: {
            totalRetries: 3,
            passedOnRetry: 2,
            failedRetries: 2,
            retryPattern: [false, false, true],
            needsAttention: true,
          },
        }),
      ];
      const stats = createSuiteStats();

      const recommendations = analyzer.generateRecommendations(results, stats);

      const retryRec = recommendations.find(r => r.type === 'retry');
      expect(retryRec).toBeDefined();
      expect(retryRec?.affectedTests).toContain('test-1');
      expect(retryRec?.icon).toBe('🔄');
    });

    it('generates performance recommendations for slowing tests', () => {
      const analyzer = new AIAnalyzer();
      const results = [
        createTestResult({ testId: 'test-1', performanceTrend: '↑ 50%' }),
        createTestResult({ testId: 'test-2', performanceTrend: '↓ 10%' }),
      ];
      const stats = createSuiteStats();

      const recommendations = analyzer.generateRecommendations(results, stats);

      const perfRec = recommendations.find(r => r.type === 'performance');
      expect(perfRec).toBeDefined();
      expect(perfRec?.affectedTests).toContain('test-1');
      expect(perfRec?.affectedTests).not.toContain('test-2');
      expect(perfRec?.icon).toBe('🐢');
    });

    it('generates suite pass rate recommendation when below 90%', () => {
      const analyzer = new AIAnalyzer();
      const results: TestResultData[] = [];
      const stats = createSuiteStats({ passRate: 75 });

      const recommendations = analyzer.generateRecommendations(results, stats);

      const suiteRec = recommendations.find(
        r => r.type === 'suite' && r.title === 'Improve Suite Pass Rate'
      );
      expect(suiteRec).toBeDefined();
      expect(suiteRec?.description).toContain('75%');
      expect(suiteRec?.icon).toBe('📊');
    });

    it('does not generate pass rate recommendation when at or above 90%', () => {
      const analyzer = new AIAnalyzer();
      const results: TestResultData[] = [];
      const stats = createSuiteStats({ passRate: 95 });

      const recommendations = analyzer.generateRecommendations(results, stats);

      const passRateRec = recommendations.find(
        r => r.type === 'suite' && r.title === 'Improve Suite Pass Rate'
      );
      expect(passRateRec).toBeUndefined();
    });

    it('generates stability recommendation when below 70', () => {
      const analyzer = new AIAnalyzer();
      const results: TestResultData[] = [];
      const stats = createSuiteStats({ averageStability: 55 });

      const recommendations = analyzer.generateRecommendations(results, stats);

      const stabilityRec = recommendations.find(
        r => r.type === 'suite' && r.title === 'Improve Suite Stability'
      );
      expect(stabilityRec).toBeDefined();
      expect(stabilityRec?.description).toContain('55');
      expect(stabilityRec?.icon).toBe('⚠️');
    });

    it('sorts recommendations by priority (highest first)', () => {
      const analyzer = new AIAnalyzer();
      const results = [
        createTestResult({ testId: 'test-1', flakinessScore: 0.5, flakinessStatus: 'flaky' }),
        createTestResult({ testId: 'test-2', performanceTrend: '↑ 50%' }),
      ];
      const stats = createSuiteStats({ passRate: 75, averageStability: 55 });

      const recommendations = analyzer.generateRecommendations(results, stats);

      expect(recommendations.map(r => [r.priority, r.title])).toEqual([
        [95, 'Improve Suite Pass Rate'],
        [90, 'Fix Flaky Tests'],
        [85, 'Improve Suite Stability'],
        [60, 'Improve Test Performance'],
      ]);
    });
  });
});
