import * as fs from 'fs';
import * as path from 'path';
import type { TestResult } from '@playwright/test/reporter';
import type { AttachmentData, CustomAttachment, SnapshotAttachment } from '../types';
import { COVERAGE_ATTACHMENT_NAME } from '../coverage/payload';
import { A11Y_ATTACHMENT_NAME } from './a11y-collector';
import { METADATA_ATTACHMENT_NAME } from './metadata-collector';

const INLINE_TEXT_TYPES = new Set(['text/plain', 'text/markdown', 'text/csv', 'application/json']);
const INLINE_TEXT_LIMIT = 64 * 1024;
const SNAPSHOT_ROLES = ['expected', 'actual', 'diff'] as const;
type SnapshotRole = (typeof SNAPSHOT_ROLES)[number];
// Playwright names the images of a failed image assertion <name>-expected.png, <name>-actual.png and <name>-diff.png.
// The extension is required: an image a test attaches as "visual-diff" stays a screenshot.
const SNAPSHOT_IMAGE = /^(.+)-(expected|actual|diff)(\.[^./\\]+)$/;

export interface AttachmentCollectorOptions {
  cspSafe?: boolean;           // If true, save screenshots as files instead of base64
  outputDir?: string;          // Directory to save screenshot files (required if cspSafe)
  reportName?: string;         // Screenshot file prefix, so reports sharing outputDir keep their own files
}

/**
 * Collects and processes test attachments (screenshots, videos, traces)
 */
export class AttachmentCollector {
  private options: AttachmentCollectorOptions;
  private screenshotCounter: number = 0;

  constructor(options: AttachmentCollectorOptions = {}) {
    this.options = {
      cspSafe: false,
      ...options,
    };
  }

  /**
   * Ensure the output directory exists
   */
  private ensureOutputDir(): string {
    if (!this.options.outputDir) {
      throw new Error('outputDir is required when cspSafe is enabled');
    }
    if (!fs.existsSync(this.options.outputDir)) {
      fs.mkdirSync(this.options.outputDir, { recursive: true });
    }
    return this.options.outputDir;
  }

  /**
   * Save a screenshot to file and return relative path
   * Screenshots are saved directly in the output directory (same as HTML) for Jenkins compatibility
   */
  private saveScreenshotToFile(buffer: Buffer, contentType: string): string {
    const outputDir = this.ensureOutputDir();
    const ext = contentType.includes('png') ? 'png' : 'jpg';
    const prefix = this.options.reportName ? `${this.options.reportName}-` : '';
    const filename = `${prefix}screenshot-${++this.screenshotCounter}.${ext}`;
    const filePath = path.join(outputDir, filename);
    fs.writeFileSync(filePath, buffer);
    // Return just the filename (same directory as HTML)
    return filename;
  }

  /**
   * Collect all attachments from a test result
   * @param result - Playwright TestResult
   * @param inline - Keep screenshots as data URIs even with cspSafe; saveInlineScreenshots writes them later
   * @returns Attachment data with base64 screenshots (or file paths if cspSafe) and file paths
   */
  collectAttachments(result: TestResult, inline = false): AttachmentData {
    const attachments: AttachmentData = {
      screenshots: [],
      videos: [],
      traces: [],
      custom: [],  // Issue #15: Support custom attachments
    };

    // Standard Playwright attachment names to exclude from custom collection
    // Coverage payloads are raw V8 data for the coverage collector, not something to show per test.
    const standardNames = new Set(['screenshot', 'video', 'trace', COVERAGE_ATTACHMENT_NAME, A11Y_ATTACHMENT_NAME, METADATA_ATTACHMENT_NAME]);

    // Collect screenshots (both standard and custom image attachments)
    const screenshots = result.attachments.filter(
      a => (a.name === 'screenshot' || a.contentType.startsWith('image/'))
    );
    const snapshots: SnapshotAttachment[] = [];
    const latest = new Map<string, SnapshotAttachment>();

    const baselines = new Map<SnapshotAttachment, Buffer>();

    for (const screenshot of screenshots) {
      const body = this.imageBody(screenshot);
      if (!body) continue;
      const [, base, role, ext] = (SNAPSHOT_IMAGE.exec(screenshot.name) ?? []) as [string?, string?, SnapshotRole?, string?];
      if (!role) {
        attachments.screenshots.push(this.imageSrc(body, screenshot.contentType, inline));
        continue;
      }
      const name = `${base}${ext}`;
      let entry = latest.get(name);
      // A role seen twice means the same snapshot name failed again
      if (!entry || entry[role]) {
        entry = { name };
        latest.set(name, entry);
        snapshots.push(entry);
      }
      // With no baseline, Playwright writes the actual image as the baseline and attaches it as expected too.
      if (role === 'actual' && entry.expected && baselines.get(entry)?.equals(body)) {
        entry.actual = entry.expected;
        delete entry.expected;
        latest.delete(name);
        continue;
      }
      if (role === 'expected') baselines.set(entry, body);
      entry[role] = this.imageSrc(body, screenshot.contentType, inline);
    }
    if (snapshots.length > 0) attachments.snapshots = snapshots;

    // Collect videos
    const videos = result.attachments.filter(
      a => a.name === 'video' && a.contentType.startsWith('video/')
    );

    for (const video of videos) {
      if (video.path) {
        attachments.videos.push(this.linkPath(video.path));
      }
    }

    // Collect traces (NEW for PR #2)
    const traces = result.attachments.filter(
      a => a.name === 'trace' && a.path
    );

    for (const trace of traces) {
      if (trace.path) {
        attachments.traces.push(trace.path);
      }
    }

    // Issue #15: Collect custom attachments (non-standard attachments from testInfo.attach())
    const customAttachments = result.attachments.filter(
      a => !standardNames.has(a.name) && !a.contentType.startsWith('image/')
    );

    for (const custom of customAttachments) {
      const customData: CustomAttachment = {
        name: custom.name,
        contentType: custom.contentType,
      };

      if (custom.path) {
        customData.path = this.linkPath(custom.path);
      } else if (custom.body) {
        // Convert body to base64 for inline display
        customData.body = custom.body.toString('base64');
      }

      const text = this.inlineText(custom);
      if (text !== undefined) customData.text = text;

      attachments.custom.push(customData);
    }

    return attachments;
  }

  // Data URI, or the name of the file written with cspSafe
  private imageBody(image: TestResult['attachments'][number]): Buffer | undefined {
    if (image.body || !image.path) return image.body;
    try {
      return fs.readFileSync(image.path);
    } catch (err) {
      console.warn(`Failed to read screenshot: ${image.path}`, err);
      return undefined;
    }
  }

  private imageSrc(body: Buffer, contentType: string, inline: boolean): string {
    if (this.options.cspSafe && !inline) return this.saveScreenshotToFile(body, contentType);
    return `data:${contentType};base64,${body.toString('base64')}`;
  }

  /**
   * With cspSafe, write screenshots and snapshot images collected with `inline` to files, in place
   * @param screenshots - Screenshot list from collectAttachments
   * @param snapshots - Snapshot list from collectAttachments
   */
  saveInlineScreenshots(screenshots: string[], snapshots: SnapshotAttachment[] = []): void {
    if (!this.options.cspSafe) return;
    const save = (src: string): string => {
      const dataUri = /^data:([^;,]+);base64,(.*)$/.exec(src);
      return dataUri ? this.saveScreenshotToFile(Buffer.from(dataUri[2], 'base64'), dataUri[1]) : src;
    };
    for (let i = 0; i < screenshots.length; i++) screenshots[i] = save(screenshots[i]);
    for (const snapshot of snapshots) {
      for (const role of SNAPSHOT_ROLES) {
        const src = snapshot[role];
        if (src) snapshot[role] = save(src);
      }
    }
  }

  // The report is a static file and cannot fetch an attachment, so a preview needs the text embedded.
  private inlineText(attachment: TestResult['attachments'][number]): string | undefined {
    if (!INLINE_TEXT_TYPES.has(attachment.contentType.split(';')[0].trim().toLowerCase())) return undefined;
    try {
      let content = attachment.body;
      if (attachment.path) {
        if (fs.statSync(attachment.path).size > INLINE_TEXT_LIMIT) return undefined;
        content = fs.readFileSync(attachment.path);
      }
      if (!content || content.length > INLINE_TEXT_LIMIT) return undefined;
      return new TextDecoder('utf-8', { fatal: true }).decode(content);
    } catch {
      return undefined;
    }
  }

  // The report links files relative to itself, so they still resolve when it is served or moved with them.
  private linkPath(file: string): string {
    return this.options.outputDir ? path.relative(this.options.outputDir, file).split(path.sep).join('/') : file;
  }

  /**
   * Get the first screenshot (for backwards compatibility)
   * @param attachments - Attachment data
   * @returns First screenshot data URI or undefined
   */
  getFirstScreenshot(attachments: AttachmentData): string | undefined {
    return attachments.screenshots[0];
  }

  /**
   * Get the first video path (for backwards compatibility)
   * @param attachments - Attachment data
   * @returns First video path or undefined
   */
  getFirstVideo(attachments: AttachmentData): string | undefined {
    return attachments.videos[0];
  }

  /**
   * Check if test has any attachments
   * @param attachments - Attachment data
   * @returns True if any attachments exist
   */
  hasAttachments(attachments: AttachmentData): boolean {
    return attachments.screenshots.length > 0 ||
           (attachments.snapshots?.length ?? 0) > 0 ||
           attachments.videos.length > 0 ||
           attachments.traces.length > 0 ||
           attachments.custom.length > 0;
  }
}
