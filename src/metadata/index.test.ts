import { describe, it, expect } from 'vitest';
import { setMetadata } from '.';
import { collectMetadata } from '../collectors/metadata-collector';

function fakeTestInfo() {
  const attachments: Array<{ name: string; contentType: string; body?: Buffer }> = [];
  return {
    attachments,
    attach: async (name: string, { body, contentType }: { body: string; contentType: string }) => {
      attachments.push({ name, contentType, body: Buffer.from(body) });
    },
  };
}

const other = { name: 'notes', contentType: 'application/json', body: Buffer.from('{"team":"wrong"}') };
const raw = (text: string) => ({ name: 'smart-reporter-metadata', contentType: 'application/json', body: Buffer.from(text) });

describe('setMetadata and collectMetadata', () => {
  it('merges repeated calls, last value wins, and keeps value types', async () => {
    const info = fakeTestInfo();
    await setMetadata(info as never, { team: 'payments', build: 412 });
    await setMetadata(info as never, { team: 'checkout', smoke: false });
    expect(collectMetadata({ attachments: [other, ...info.attachments] })).toEqual({ team: 'checkout', build: 412, smoke: false });
  });

  it('is undefined for a test that set none', () => {
    expect(collectMetadata({ attachments: [other] })).toBeUndefined();
  });

  it('drops values that are not flat, and bodies that are not an object', () => {
    expect(collectMetadata({ attachments: [raw('{"a":{"b":1},"c":null,"d":"kept"}'), raw('not json'), raw('["x"]'), raw('null')] })).toEqual({ d: 'kept' });
  });

  it('keeps a __proto__ key as data', () => {
    const metadata = collectMetadata({ attachments: [raw('{"__proto__":"x"}')] })!;
    expect(Object.keys(metadata)).toEqual(['__proto__']);
  });
});
