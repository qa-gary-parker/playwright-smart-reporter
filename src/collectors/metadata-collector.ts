import type { TestMetadata } from '../types';

export const METADATA_ATTACHMENT_NAME = 'smart-reporter-metadata';

/** Every setMetadata() call of one attempt, merged in call order. */
export function collectMetadata(result: { attachments: Array<{ name: string; body?: Buffer }> }): TestMetadata | undefined {
  const entries: Array<[string, TestMetadata[string]]> = [];
  for (const { name, body } of result.attachments) {
    if (name !== METADATA_ATTACHMENT_NAME || !body) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(body.toString('utf-8'));
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
    for (const [key, value] of Object.entries(parsed)) {
      if (['string', 'number', 'boolean'].includes(typeof value)) entries.push([key, value]);
    }
  }
  return entries.length ? Object.fromEntries(entries) : undefined;
}
