import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import { AttachmentCollector } from './attachment-collector';
import type { TestResult } from '@playwright/test/reporter';

vi.mock('fs');

function makeTestResult(attachments: TestResult['attachments']): TestResult {
  return {
    attachments,
    annotations: [],
    status: 'passed',
    duration: 1000,
    startTime: new Date(),
    retry: 0,
    parallelIndex: 0,
    workerIndex: 0,
    steps: [],
    errors: [],
    stderr: [],
    stdout: [],
  };
}

describe('AttachmentCollector', () => {
  const mockFs = vi.mocked(fs);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('screenshot handling', () => {
    it('collects screenshot from body as base64 data URI', () => {
      const imgBuffer = Buffer.from('fake-png-data');
      const result = makeTestResult([
        { name: 'screenshot', contentType: 'image/png', body: imgBuffer },
      ]);
      const collector = new AttachmentCollector();

      const attachments = collector.collectAttachments(result);

      expect(attachments.screenshots.length).toBe(1);
      expect(attachments.screenshots[0]).toBe(
        `data:image/png;base64,${imgBuffer.toString('base64')}`
      );
    });

    it('collects screenshot from path by reading file', () => {
      const imgBuffer = Buffer.from('fake-png-from-disk');
      mockFs.readFileSync.mockReturnValue(imgBuffer);

      const result = makeTestResult([
        { name: 'screenshot', contentType: 'image/png', path: '/tmp/screenshot.png' },
      ]);
      const collector = new AttachmentCollector();

      const attachments = collector.collectAttachments(result);

      expect(mockFs.readFileSync).toHaveBeenCalledWith('/tmp/screenshot.png');
      expect(attachments.screenshots.length).toBe(1);
      expect(attachments.screenshots[0]).toContain('data:image/png;base64,');
    });

    it('warns and skips when screenshot path cannot be read', () => {
      mockFs.readFileSync.mockImplementation(() => { throw new Error('ENOENT'); });
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const result = makeTestResult([
        { name: 'screenshot', contentType: 'image/png', path: '/missing/screenshot.png' },
      ]);
      const collector = new AttachmentCollector();

      const attachments = collector.collectAttachments(result);

      expect(attachments.screenshots.length).toBe(0);
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Failed to read screenshot'),
        expect.any(Error),
      );
      consoleSpy.mockRestore();
    });

    it('collects custom image attachments (not named "screenshot")', () => {
      const imgBuffer = Buffer.from('custom-image');
      const result = makeTestResult([
        { name: 'comparison-diff', contentType: 'image/jpeg', body: imgBuffer },
      ]);
      const collector = new AttachmentCollector();

      const attachments = collector.collectAttachments(result);

      expect(attachments.screenshots.length).toBe(1);
      expect(attachments.screenshots[0]).toContain('data:image/jpeg;base64,');
    });
  });

  describe('video handling', () => {
    it('collects video path', () => {
      const result = makeTestResult([
        { name: 'video', contentType: 'video/webm', path: '/tmp/video.webm' },
      ]);
      const collector = new AttachmentCollector();

      const attachments = collector.collectAttachments(result);

      expect(attachments.videos).toEqual(['/tmp/video.webm']);
    });

    it('links videos and file attachments relative to the report, so they work when the report is served or moved', () => {
      const result = makeTestResult([
        { name: 'video', contentType: 'video/webm', path: '/work/test-results/login/video.webm' },
        { name: 'error-context', contentType: 'text/markdown', path: '/work/test-results/login/error-context.md' },
      ]);
      const attachments = new AttachmentCollector({ outputDir: '/work/reports' }).collectAttachments(result);

      expect(attachments.videos).toEqual(['../test-results/login/video.webm']);
      expect(attachments.custom).toEqual([{ name: 'error-context', contentType: 'text/markdown', path: '../test-results/login/error-context.md' }]);
    });

    it('ignores video without path', () => {
      const result = makeTestResult([
        { name: 'video', contentType: 'video/webm' },
      ]);
      const collector = new AttachmentCollector();

      const attachments = collector.collectAttachments(result);

      expect(attachments.videos).toEqual([]);
    });
  });

  describe('trace handling', () => {
    it('collects trace file path', () => {
      const result = makeTestResult([
        { name: 'trace', contentType: 'application/zip', path: '/tmp/trace.zip' },
      ]);
      const collector = new AttachmentCollector();

      const attachments = collector.collectAttachments(result);

      expect(attachments.traces).toEqual(['/tmp/trace.zip']);
    });

    it('ignores trace without path', () => {
      const result = makeTestResult([
        { name: 'trace', contentType: 'application/zip' },
      ]);
      const collector = new AttachmentCollector();

      const attachments = collector.collectAttachments(result);

      expect(attachments.traces).toEqual([]);
    });
  });

  describe('custom attachment handling', () => {
    it('collects custom attachment with path', () => {
      const result = makeTestResult([
        { name: 'har-log', contentType: 'application/json', path: '/tmp/network.har' },
      ]);
      const collector = new AttachmentCollector();

      const attachments = collector.collectAttachments(result);

      expect(attachments.custom.length).toBe(1);
      expect(attachments.custom[0]).toEqual({
        name: 'har-log',
        contentType: 'application/json',
        path: '/tmp/network.har',
      });
    });

    it('collects custom attachment with body as base64', () => {
      const body = Buffer.from('{"key":"value"}');
      const result = makeTestResult([
        { name: 'api-response', contentType: 'application/json', body },
      ]);
      const collector = new AttachmentCollector();

      const attachments = collector.collectAttachments(result);

      expect(attachments.custom.length).toBe(1);
      expect(attachments.custom[0].name).toBe('api-response');
      expect(attachments.custom[0].body).toBe(body.toString('base64'));
    });

    it('excludes standard attachment names from custom', () => {
      const result = makeTestResult([
        { name: 'screenshot', contentType: 'image/png', body: Buffer.from('img') },
        { name: 'video', contentType: 'video/webm', path: '/tmp/video.webm' },
        { name: 'trace', contentType: 'application/zip', path: '/tmp/trace.zip' },
        { name: 'custom-data', contentType: 'text/plain', body: Buffer.from('data') },
      ]);
      const collector = new AttachmentCollector();

      const attachments = collector.collectAttachments(result);

      expect(attachments.custom.length).toBe(1);
      expect(attachments.custom[0].name).toBe('custom-data');
    });

    it('excludes accessibility scan payloads from custom attachments', () => {
      const result = makeTestResult([{ name: 'smart-reporter-a11y', contentType: 'application/json', body: Buffer.from('{}') }]);
      expect(new AttachmentCollector().collectAttachments(result).custom).toEqual([]);
    });

    it('excludes coverage payloads from custom attachments', () => {
      const result = makeTestResult([
        { name: 'smart-reporter-coverage', contentType: 'application/vnd.smart-reporter.coverage+json', body: Buffer.from('{}') },
        { name: 'custom-data', contentType: 'text/plain', body: Buffer.from('data') },
      ]);

      const attachments = new AttachmentCollector().collectAttachments(result);

      expect(attachments.custom.map((a) => a.name)).toEqual(['custom-data']);
    });

    it('excludes image content types from custom (they go to screenshots)', () => {
      const result = makeTestResult([
        { name: 'visual-diff', contentType: 'image/png', body: Buffer.from('img') },
      ]);
      const collector = new AttachmentCollector();

      const attachments = collector.collectAttachments(result);

      expect(attachments.screenshots.length).toBe(1);
      expect(attachments.custom.length).toBe(0);
    });
  });

  describe('inline text', () => {
    const LIMIT = 64 * 1024;
    const custom = (attachment: TestResult['attachments'][number]) => new AttachmentCollector().collectAttachments(makeTestResult([attachment])).custom[0];

    it.each([
      ['text/plain', 'line 1\nline 2'],
      ['text/markdown', '# Title\n\n- item'],
      ['text/csv', 'a,b\n1,2'],
      ['application/json', '{"key":"välue"}'],
      ['Text/Plain; charset=utf-8', 'with parameters'],
    ])('sets text on a %s body attachment and keeps the body', (contentType, content) => {
      const body = Buffer.from(content);
      expect(custom({ name: 'note', contentType, body })).toEqual({ name: 'note', contentType, body: body.toString('base64'), text: content });
    });

    it('sets text on a path attachment from the file and keeps the link', () => {
      mockFs.statSync.mockReturnValue({ size: 9 } as fs.Stats);
      mockFs.readFileSync.mockReturnValue(Buffer.from('from disk'));

      expect(custom({ name: 'log', contentType: 'text/plain', path: '/tmp/run.log' })).toEqual({ name: 'log', contentType: 'text/plain', path: '/tmp/run.log', text: 'from disk' });
      expect(mockFs.readFileSync).toHaveBeenCalledWith('/tmp/run.log');
    });

    it('sets text at 64 KB, and sets none one byte over, so a secret across the limit never shows in part', () => {
      const secret = 'token=tok-unit-12345678';
      const atLimit = 'a'.repeat(LIMIT);
      const over = Buffer.from('a'.repeat(LIMIT - 10) + secret);

      expect(custom({ name: 'log', contentType: 'text/plain', body: Buffer.from(atLimit) }).text).toBe(atLimit);
      expect(custom({ name: 'log', contentType: 'text/plain', body: over })).toEqual({ name: 'log', contentType: 'text/plain', body: over.toString('base64') });
    });

    it('sets no text on a 65 KB file and does not read it', () => {
      mockFs.statSync.mockReturnValue({ size: 65 * 1024 } as fs.Stats);

      expect(custom({ name: 'log', contentType: 'text/csv', path: '/tmp/big.csv' })).toEqual({ name: 'log', contentType: 'text/csv', path: '/tmp/big.csv' });
      expect(mockFs.readFileSync).not.toHaveBeenCalled();
    });

    it('sets no text on a binary type', () => {
      const body = Buffer.from('PK plain bytes');
      expect(custom({ name: 'bundle', contentType: 'application/zip', body })).toEqual({ name: 'bundle', contentType: 'application/zip', body: body.toString('base64') });
    });

    it('sets no text when the content is not UTF-8', () => {
      const body = Buffer.from([0x63, 0x61, 0x66, 0xe9]);
      expect(custom({ name: 'latin1', contentType: 'text/plain', body })).toEqual({ name: 'latin1', contentType: 'text/plain', body: body.toString('base64') });
    });

    it('keeps the link when the file cannot be read', () => {
      mockFs.statSync.mockImplementation(() => {
        throw new Error('ENOENT');
      });

      expect(custom({ name: 'log', contentType: 'text/plain', path: '/tmp/gone.log' })).toEqual({ name: 'log', contentType: 'text/plain', path: '/tmp/gone.log' });
    });
  });

  describe('CSP-safe mode', () => {
    it('saves screenshot to file instead of base64 when cspSafe is true', () => {
      mockFs.existsSync.mockReturnValue(true);
      mockFs.writeFileSync.mockImplementation(() => {});

      const imgBuffer = Buffer.from('png-data');
      const result = makeTestResult([
        { name: 'screenshot', contentType: 'image/png', body: imgBuffer },
      ]);
      const collector = new AttachmentCollector({
        cspSafe: true,
        outputDir: '/output',
      });

      const attachments = collector.collectAttachments(result);

      expect(mockFs.writeFileSync).toHaveBeenCalledWith(
        expect.stringContaining('/output/screenshot-'),
        imgBuffer,
      );
      expect(attachments.screenshots[0]).toMatch(/^screenshot-\d+\.png$/);
    });

    it('prefixes screenshot files with the report name so reports sharing a folder do not overwrite each other', () => {
      mockFs.existsSync.mockReturnValue(true);
      mockFs.writeFileSync.mockImplementation(() => {});
      const result = () => makeTestResult([{ name: 'screenshot', contentType: 'image/png', body: Buffer.from('png') }]);

      const a = new AttachmentCollector({ cspSafe: true, outputDir: '/output', reportName: 'a' }).collectAttachments(result());
      const b = new AttachmentCollector({ cspSafe: true, outputDir: '/output', reportName: 'b' }).collectAttachments(result());

      expect(mockFs.writeFileSync.mock.calls.map(([file]) => file)).toEqual(['/output/a-screenshot-1.png', '/output/b-screenshot-1.png']);
      expect([a.screenshots, b.screenshots]).toEqual([['a-screenshot-1.png'], ['b-screenshot-1.png']]);
    });

    it('creates output directory if it does not exist', () => {
      mockFs.existsSync.mockReturnValue(false);
      mockFs.mkdirSync.mockImplementation(() => undefined as any);
      mockFs.writeFileSync.mockImplementation(() => {});

      const result = makeTestResult([
        { name: 'screenshot', contentType: 'image/png', body: Buffer.from('png') },
      ]);
      const collector = new AttachmentCollector({
        cspSafe: true,
        outputDir: '/new-output',
      });

      collector.collectAttachments(result);

      expect(mockFs.mkdirSync).toHaveBeenCalledWith('/new-output', { recursive: true });
    });

    it('throws when cspSafe is true but outputDir is not set', () => {
      const result = makeTestResult([
        { name: 'screenshot', contentType: 'image/png', body: Buffer.from('png') },
      ]);
      const collector = new AttachmentCollector({ cspSafe: true });

      expect(() => collector.collectAttachments(result)).toThrow(
        'outputDir is required when cspSafe is enabled'
      );
    });

    it('uses jpg extension for jpeg content type', () => {
      mockFs.existsSync.mockReturnValue(true);
      mockFs.writeFileSync.mockImplementation(() => {});

      const result = makeTestResult([
        { name: 'screenshot', contentType: 'image/jpeg', body: Buffer.from('jpg') },
      ]);
      const collector = new AttachmentCollector({
        cspSafe: true,
        outputDir: '/output',
      });

      const attachments = collector.collectAttachments(result);

      expect(attachments.screenshots[0]).toMatch(/\.jpg$/);
    });
  });

  describe('image snapshots', () => {
    const img = (name: string, text: string, contentType = 'image/png') => ({ name, contentType, body: Buffer.from(text) });
    const uri = (text: string) => `data:image/png;base64,${Buffer.from(text).toString('base64')}`;

    it('groups the expected, actual and diff images by snapshot name and leaves them out of the screenshots', () => {
      const result = makeTestResult([
        img('home-expected.png', 'home-e'),
        img('home-actual.png', 'home-a'),
        img('home-diff.png', 'home-d'),
        img('cards/visa-expected.png', 'visa-e'),
        img('cards/visa-actual.png', 'visa-a'),
        img('screenshot', 'failure'),
      ]);

      const attachments = new AttachmentCollector().collectAttachments(result);

      expect(attachments.snapshots).toEqual([
        { name: 'home.png', expected: uri('home-e'), actual: uri('home-a'), diff: uri('home-d') },
        { name: 'cards/visa.png', expected: uri('visa-e'), actual: uri('visa-a') },
      ]);
      expect(attachments.screenshots).toEqual([uri('failure')]);
    });

    it('gives an entry with the actual image only when the baseline cannot be read', () => {
      mockFs.readFileSync.mockImplementation(() => {
        throw new Error('ENOENT');
      });
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const result = makeTestResult([
        { name: 'home-expected.png', contentType: 'image/png', path: '/repo/home.png' },
        img('home-actual.png', 'home-a'),
      ]);

      const attachments = new AttachmentCollector().collectAttachments(result);

      expect(attachments.snapshots).toEqual([{ name: 'home.png', actual: uri('home-a') }]);
      expect(attachments.screenshots).toEqual([]);
    });

    it('gives an entry with the actual image only when Playwright wrote the actual image as the missing baseline', () => {
      const result = makeTestResult([
        img('home-expected.png', 'home-a'),
        img('home-actual.png', 'home-a'),
        img('cart-expected.png', 'cart-e'),
        img('cart-actual.png', 'cart-a'),
        img('home-expected.png', 'home-a'),
        img('home-actual.png', 'home-b'),
      ]);

      const attachments = new AttachmentCollector().collectAttachments(result);

      expect(attachments.snapshots).toEqual([
        { name: 'home.png', actual: uri('home-a') },
        { name: 'cart.png', expected: uri('cart-e'), actual: uri('cart-a') },
        { name: 'home.png', expected: uri('home-a'), actual: uri('home-b') },
      ]);
    });

    it('with cspSafe, writes one file for a snapshot with a missing baseline', () => {
      mockFs.existsSync.mockReturnValue(true);
      mockFs.writeFileSync.mockImplementation(() => {});
      const result = makeTestResult([img('home-expected.png', 'home-a'), img('home-actual.png', 'home-a')]);

      const attachments = new AttachmentCollector({ cspSafe: true, outputDir: '/output' }).collectAttachments(result);

      expect(attachments.snapshots).toEqual([{ name: 'home.png', actual: 'screenshot-1.png' }]);
      expect(mockFs.writeFileSync.mock.calls).toEqual([['/output/screenshot-1.png', Buffer.from('home-a')]]);
    });

    it('starts a new entry when the same snapshot name fails again in one attempt', () => {
      const result = makeTestResult([
        img('home-expected.png', 'e1'),
        img('home-actual.png', 'a1'),
        img('home-expected.png', 'e2'),
        img('home-actual.png', 'a2'),
        img('home-diff.png', 'd2'),
      ]);

      expect(new AttachmentCollector().collectAttachments(result).snapshots).toEqual([
        { name: 'home.png', expected: uri('e1'), actual: uri('a1') },
        { name: 'home.png', expected: uri('e2'), actual: uri('a2'), diff: uri('d2') },
      ]);
    });

    it('leaves text snapshots in the custom attachments and adds no snapshots field without an image snapshot', () => {
      const result = makeTestResult([
        img('api-expected.txt', 'old', 'text/plain'),
        img('api-actual.txt', 'new', 'text/plain'),
        img('screenshot', 'failure'),
      ]);

      const attachments = new AttachmentCollector().collectAttachments(result);

      expect(attachments.custom.map((c) => c.name)).toEqual(['api-expected.txt', 'api-actual.txt']);
      expect(attachments).not.toHaveProperty('snapshots');
    });

    it('with cspSafe, writes the three images to files and the entry holds their names', () => {
      mockFs.existsSync.mockReturnValue(true);
      mockFs.writeFileSync.mockImplementation(() => {});
      const result = makeTestResult([img('home-expected.png', 'home-e'), img('home-actual.png', 'home-a'), img('home-diff.png', 'home-d')]);

      const attachments = new AttachmentCollector({ cspSafe: true, outputDir: '/output' }).collectAttachments(result);

      expect(attachments.snapshots).toEqual([{ name: 'home.png', expected: 'screenshot-1.png', actual: 'screenshot-2.png', diff: 'screenshot-3.png' }]);
      expect(mockFs.writeFileSync.mock.calls).toEqual([
        ['/output/screenshot-1.png', Buffer.from('home-e')],
        ['/output/screenshot-2.png', Buffer.from('home-a')],
        ['/output/screenshot-3.png', Buffer.from('home-d')],
      ]);
    });

    it('with cspSafe, saveInlineScreenshots writes the snapshot images kept in memory for a retry', () => {
      mockFs.existsSync.mockReturnValue(true);
      mockFs.writeFileSync.mockImplementation(() => {});
      const collector = new AttachmentCollector({ cspSafe: true, outputDir: '/output' });
      const attachments = collector.collectAttachments(makeTestResult([img('home-expected.png', 'home-e'), img('home-actual.png', 'home-a')]), true);
      expect(attachments.snapshots).toEqual([{ name: 'home.png', expected: uri('home-e'), actual: uri('home-a') }]);
      expect(mockFs.writeFileSync).not.toHaveBeenCalled();

      collector.saveInlineScreenshots(attachments.screenshots, attachments.snapshots);

      expect(attachments.snapshots).toEqual([{ name: 'home.png', expected: 'screenshot-1.png', actual: 'screenshot-2.png' }]);
      expect(mockFs.writeFileSync.mock.calls).toEqual([
        ['/output/screenshot-1.png', Buffer.from('home-e')],
        ['/output/screenshot-2.png', Buffer.from('home-a')],
      ]);
    });
  });

  describe('utility methods', () => {
    it('getFirstScreenshot returns first screenshot', () => {
      const collector = new AttachmentCollector();
      const attachments = {
        screenshots: ['data:image/png;base64,AAA', 'data:image/png;base64,BBB'],
        videos: [],
        traces: [],
        custom: [],
      };

      expect(collector.getFirstScreenshot(attachments)).toBe('data:image/png;base64,AAA');
    });

    it('getFirstScreenshot returns undefined when empty', () => {
      const collector = new AttachmentCollector();
      const attachments = { screenshots: [], videos: [], traces: [], custom: [] };

      expect(collector.getFirstScreenshot(attachments)).toBeUndefined();
    });

    it('getFirstVideo returns first video path', () => {
      const collector = new AttachmentCollector();
      const attachments = {
        screenshots: [],
        videos: ['/tmp/video1.webm', '/tmp/video2.webm'],
        traces: [],
        custom: [],
      };

      expect(collector.getFirstVideo(attachments)).toBe('/tmp/video1.webm');
    });

    it('hasAttachments returns true when screenshots exist', () => {
      const collector = new AttachmentCollector();
      expect(collector.hasAttachments({
        screenshots: ['data:img'],
        videos: [],
        traces: [],
        custom: [],
      })).toBe(true);
    });

    it('hasAttachments returns true when custom attachments exist', () => {
      const collector = new AttachmentCollector();
      expect(collector.hasAttachments({
        screenshots: [],
        videos: [],
        traces: [],
        custom: [{ name: 'log', contentType: 'text/plain' }],
      })).toBe(true);
    });

    it('hasAttachments returns false when all arrays are empty', () => {
      const collector = new AttachmentCollector();
      expect(collector.hasAttachments({
        screenshots: [],
        videos: [],
        traces: [],
        custom: [],
      })).toBe(false);
    });
  });
});
