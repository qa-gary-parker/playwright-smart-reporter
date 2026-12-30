import { test } from '@playwright/test';
import * as fs from 'fs';

// No browser: each attempt attaches a "video" by path, and the retry also attaches a log file.
test('pays #1 at 100%', async ({}, testInfo) => {
  const attachFile = async (name: string, file: string, contentType: string) => {
    const source = testInfo.outputPath(file);
    fs.writeFileSync(source, `${name} of attempt ${testInfo.retry + 1}`);
    await testInfo.attach(name, { path: source, contentType });
  };
  await attachFile('video', 'video.webm', 'video/webm');
  if (testInfo.retry === 0) throw new Error('first attempt fails');
  await attachFile('server log', 'server.log', 'application/octet-stream');
});
