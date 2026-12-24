import { test, expect } from '@playwright/test';
import { setMetadata } from '../../dist/metadata';

test('sets metadata', async ({}, testInfo) => {
  await setMetadata(testInfo, { team: 'payments', build: 412 });
  await setMetadata(testInfo, { smoke: true });
});

test('sets metadata on each attempt', async ({}, testInfo) => {
  await setMetadata(testInfo, testInfo.retry ? { attempt: 2 } : { attempt: 1, onlyFirst: true });
  expect(testInfo.retry).toBe(1);
});

test('sets none', () => {});
