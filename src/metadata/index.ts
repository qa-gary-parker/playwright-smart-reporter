import type { TestInfo } from '@playwright/test';
import { METADATA_ATTACHMENT_NAME } from '../collectors/metadata-collector';
import type { TestMetadata } from '../types';

export type { MetadataValue, TestMetadata } from '../types';

/** Attaches key/value data to the running test. Repeated calls merge, and the last value for a key wins. */
export async function setMetadata(testInfo: TestInfo, data: TestMetadata): Promise<void> {
  await testInfo.attach(METADATA_ATTACHMENT_NAME, { body: JSON.stringify(data), contentType: 'application/json' });
}
