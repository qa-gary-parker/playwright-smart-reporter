import { test, expect } from '@playwright/test';

// 16x16 images of one colour, no browser. The committed baseline banner.png is the red one.
const RED = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAGUlEQVR42mM4wcDwnxLMMGrAqAGjBgwXAwAftMcQfo543wAAAABJRU5ErkJggg==';
const BLUE = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAGElEQVR42mNgYDjxnzI8asCoAaMGDBMDAI+WxxAGdld9AAAAAElFTkSuQmCC';
const png = (base64: string) => Buffer.from(base64, 'base64');

test('differs from the baseline every time', async ({}, testInfo) => {
  await testInfo.attach('screenshot', { body: png(BLUE), contentType: 'image/png' });
  expect(png(BLUE)).toMatchSnapshot('banner.png');
});

test('differs from the baseline once', async ({}, testInfo) => {
  expect(png(testInfo.retry ? RED : BLUE)).toMatchSnapshot('banner.png');
});
