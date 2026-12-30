import { expect, test } from '@playwright/test';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DIR = path.resolve(__dirname, '../../../.ui-specimen');
const url = (query: string, hash = '') => pathToFileURL(path.join(DIR, 'preview.html')).href + `?${query}` + hash;
const detailHeading = (page: import('@playwright/test').Page) => page.getByRole('article', { name: 'Test detail' }).getByRole('heading', { level: 2 });

test('a deep link restores queue, filter, and test from a cold load over file://', async ({ page }) => {
  const id = '[Desktop Chrome] feature-demo.spec.ts::@regression docs link navigates correctly';
  await page.goto(url('mode=light', `#/q/all?q=${encodeURIComponent('tag:@regression')}&test=${encodeURIComponent(id)}`));
  await expect(page.getByRole('link', { name: /All tests/ })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('search').getByText('@regression')).toBeVisible();
  await expect(page.locator('.pane__count')).toHaveText('2');
  await expect(detailHeading(page)).toHaveText(/@regression docs link navigates correctly/);
});

test('j and k move the selection through the list and the hash follows', async ({ page }) => {
  await page.goto(url('screen=failures&mode=light'));
  const tree = page.getByRole('tree', { name: 'Failures' });
  const selected = tree.getByRole('treeitem', { selected: true });
  await expect(selected).toContainText('pays with a saved card');
  await page.keyboard.press('j');
  await expect(selected).toContainText('navigation links are present');
  const hashQuery = new URLSearchParams(new URL(page.url()).hash.split('?')[1]);
  expect(hashQuery.get('test')).toBe('[Mobile Chrome] feature-demo.spec.ts::navigation links are present');
  await page.keyboard.press('k');
  await expect(selected).toContainText('pays with a saved card');
});

test('the palette finds a test from part of its name and opens it on Enter', async ({ page }) => {
  await page.goto(url('screen=insights&mode=light'));
  await page.keyboard.press('ControlOrMeta+k');
  const input = page.getByRole('combobox', { name: 'Search tests, views, filters, and actions' });
  await expect(input).toBeFocused();
  await input.fill('multi-step');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(detailHeading(page)).toHaveText(/multi-step user journey/);
});

test('filter tokens narrow the list and Backspace removes the last token', async ({ page }) => {
  await page.goto(url('screen=all&mode=light'));
  await expect(page.locator('.pane__count')).toHaveText('57');
  const input = page.getByRole('textbox', { name: 'Filter tests' });
  await input.fill('status:skipped ');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('search').getByText('skipped', { exact: true })).toBeVisible();
  await expect(page.locator('.pane__count')).toHaveText('6');
  await input.fill('');
  await page.keyboard.press('Backspace');
  await expect(page.locator('.pane__count')).toHaveText('57');
});

test('group counts add up to the queue total in single-key groupings', async ({ page }) => {
  // Tall enough that the virtual list renders every group header.
  await page.setViewportSize({ width: 1280, height: 4000 });
  for (const g of ['file', 'project', 'status', 'grade', 'suite', 'cluster']) {
    await page.goto(url('mode=light', `#/q/all?g=${g}`));
    const total = Number(await page.locator('.pane__count').textContent());
    const counts = await page.locator('.group__count').allTextContents();
    expect(counts.reduce((n, c) => n + Number(c), 0), `grouping ${g}`).toBe(total);
  }
});

test('the group-by menu switches grouping and the URL records it', async ({ page }) => {
  await page.goto(url('screen=all&mode=light'));
  await page.getByRole('button', { name: 'Group by' }).click();
  await page.getByRole('menuitemradio', { name: 'Tag' }).click();
  await expect(page.getByRole('treeitem', { level: 1, name: /@smoke/ })).toBeVisible();
  expect(new URL(page.url()).hash).toContain('g=tag');
});

test('c copies a failure summary of the selected test', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(url('screen=failures&mode=light'));
  await page.keyboard.press('c');
  await expect(page.getByRole('status')).toHaveText('Failure summary copied');
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text.split('\n').slice(0, 2)).toEqual([
    '**FAILED** Desktop Chrome › checkout › saved cards › pays with a saved card and applies the loyalty discount when the basket holds a subscription',
    '`checkout/payments/saved-card.spec.ts:128` · Desktop Chrome · 6.4s · 4 attempts',
  ]);
});

test('? opens the keymap with every binding', async ({ page }) => {
  await page.goto(url('screen=failures&mode=light'));
  await page.keyboard.press('?');
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dialog).toBeVisible();
  for (const label of ['Next or previous test', 'Previous or next failure', 'Next flaky test', 'Command palette', 'Filter tests', 'Copy failure summary', 'Toggle sidebar']) {
    await expect(dialog.getByText(label)).toBeVisible();
  }
});

test('g then i goes to Insights, and 1 returns to Failures', async ({ page }) => {
  await page.goto(url('screen=failures&mode=light'));
  await page.keyboard.press('g');
  await page.keyboard.press('i');
  await expect(page.getByRole('heading', { level: 1, name: 'Insights' })).toBeVisible();
  await page.keyboard.press('1');
  await expect(page.getByRole('heading', { level: 1, name: 'Failures' })).toBeVisible();
});

test('the theme menu applies a mode and remembers it', async ({ page }) => {
  await page.goto(url('screen=insights&mode=light'));
  await page.getByRole('button', { name: 'Theme' }).click();
  await page.getByRole('menuitemradio', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');
  expect(await page.evaluate(() => localStorage.getItem('smart-reporter:theme'))).toBe('{"mode":"dark","accent":"default"}');
});

test('a trend bar opens the recorded run read-only, and Back returns', async ({ page }) => {
  await page.goto(url('screen=history&tab=trends&mode=light'));
  await page.locator('.trend').first().locator('rect.trend__bar').nth(-2).click();
  await expect(page.getByRole('status').filter({ hasText: 'Read only' })).toBeVisible();
  await expect(page.locator('.pane__count')).toHaveText('12');
  await page.getByRole('button', { name: 'Back to current run' }).click();
  await expect(page.locator('.pane__count')).toHaveText('57');
});

test('10,000 rows render a window, scroll smoothly, and show the right rows', async ({ page }) => {
  await page.goto(url('screen=all&mode=light&scale=10000', '#/q/all?g=none'));
  await expect(page.locator('.pane__count')).toHaveText('10000');
  const scroller = page.getByRole('tree', { name: 'All tests' });
  expect(await page.locator('.vlist__item').count()).toBeLessThan(80);

  const frames = await scroller.evaluate(async (el) => {
    const deltas: number[] = [];
    let last = performance.now();
    for (let i = 0; i < 90; i++) {
      el.scrollTop = (el.scrollHeight - el.clientHeight) * (i / 89);
      await new Promise(requestAnimationFrame);
      const now = performance.now();
      deltas.push(now - last);
      last = now;
    }
    deltas.sort((a, b) => a - b);
    return { p95: deltas[Math.floor(deltas.length * 0.95)] };
  });
  expect(frames.p95).toBeLessThan(50);

  for (const index of [0, 5000, 9999]) {
    await scroller.evaluate((el, i) => (el.scrollTop = i * 32), index);
    await expect(page.locator('.row__name').filter({ hasText: new RegExp(` #${index}$`) })).toHaveCount(1);
  }
});

test('the coverage view lists the least covered file first and shows hit counts', async ({ page }) => {
  await page.goto(url('screen=coverage&mode=light'));
  const rows = page.getByRole('table', { name: 'Coverage by file' }).getByRole('row');
  await expect(rows.nth(1)).toContainText('app/src/format.ts');
  await expect(rows.nth(1)).toContainText('66.66%');
  await page.getByRole('button', { name: 'app/src/math.ts' }).click();
  const src = page.getByLabel('Source of app/src/math.ts with hit counts');
  await expect(src.locator('[data-state="miss"]')).toHaveCount(2);
  await expect(src.locator('.cov-src__line').nth(5)).toContainText('return a * b;');
  await expect(src.locator('.cov-src__line').nth(5)).toHaveAttribute('data-state', 'miss');
});

test('skip to content moves focus to the main area and keeps the route', async ({ page }) => {
  await page.goto(url('screen=insights&mode=light'));
  const before = page.url();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
  expect(page.url()).toBe(before);
});

test('switching tests resets per-test state such as an expanded stack', async ({ page }) => {
  await page.goto(url('screen=failures&mode=light'));
  await page.getByRole('button', { name: /Show all 37 lines/ }).click();
  await expect(page.getByRole('button', { name: /Show all 37 lines/ })).toHaveCount(0);
  await page.keyboard.press('j');
  await page.keyboard.press('k');
  await expect(page.getByRole('button', { name: /Show all 37 lines/ })).toBeVisible();
});

test('filter edits replace the history entry instead of adding one per edit', async ({ page }) => {
  await page.goto(url('screen=all&mode=light'));
  const length = await page.evaluate(() => history.length);
  const input = page.getByRole('textbox', { name: 'Filter tests' });
  for (const text of ['h', 'h2', 'h2 should']) await input.fill(text);
  await expect(page.locator('.pane__count')).toHaveText('2');
  expect(await page.evaluate(() => history.length)).toBe(length);
});

test('timeline marker lines stay within the lanes and below the anomaly note', async ({ page }) => {
  await page.goto(url('screen=failures&mode=light'));
  const note = page.getByRole('note');
  await note.scrollIntoViewIfNeeded();
  const noteBox = (await note.boundingBox())!;
  const lanes = page.locator('.timeline__track .timeline__lane');
  const firstLane = (await lanes.first().boundingBox())!;
  const lastLane = (await lanes.last().boundingBox())!;
  for (const line of ['.timeline__marker', '.timeline__playhead']) {
    const box = (await page.locator(line).boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(noteBox.y + noteBox.height);
    expect(Math.round(box.y)).toBe(Math.round(firstLane.y));
    expect(Math.round(box.y + box.height)).toBe(Math.round(lastLane.y + lastLane.height));
  }
});

test('clicking the timeline slider moves the playhead to the point clicked', async ({ page }) => {
  await page.goto(url('screen=failures&mode=light'));
  const scrub = page.getByRole('slider', { name: 'Scrub the test timeline' });
  await scrub.scrollIntoViewIfNeeded();
  const track = (await page.locator('.timeline__track').boundingBox())!;
  const slider = (await scrub.boundingBox())!;
  for (const f of [0.25, 0.75]) {
    const x = track.x + track.width * f;
    await page.mouse.click(x, slider.y + slider.height / 2);
    const head = (await page.locator('.timeline__playhead').boundingBox())!;
    expect(Math.abs(head.x + head.width / 2 - x)).toBeLessThanOrEqual(3);
  }
});

test('the top bar counts each test once, so the counts add up to the total', async ({ page }) => {
  await page.goto(url('screen=insights&mode=light'));
  const values = await page.getByLabel('Run result').locator('.count__value').allTextContents();
  expect(values.map(Number).reduce((a, b) => a + b, 0)).toBe(57);
});

test('Most flaky lists the tests history classifies as flaky or unstable, with the runs behind each score', async ({ page }) => {
  await page.goto(url('screen=insights&mode=light'));
  const panel = page.locator('.panel', { has: page.getByRole('heading', { name: 'Most flaky' }) });
  await expect(panel.locator('.lines__label')).toHaveText(['flaky network-dependent check', 'flaky network-dependent check', 'flaky behavior - random failure', 'flaky behavior - random failure']);
  await expect(panel.locator('.lines__value')).toHaveText(['99% of 11 runs', '99% of 11 runs', '64% of 11 runs', '45% of 11 runs']);
});

test('Failure clusters labels each cluster from history with its trend, and Resolved clusters lists the tests that recovered', async ({ page }) => {
  await page.goto(url('screen=insights&mode=light'));
  const clusters = page.locator('.panel', { has: page.getByRole('heading', { name: 'Failure clusters' }) });
  await expect(clusters.locator('.signal')).toHaveText([...Array(6).fill('Recurring, 4 runs'), 'New']);
  // Labels are cut to the panel width, so the full label is the tooltip
  await expect(clusters.locator('.lines__label').last()).toHaveAttribute('title', "toHaveText on getByRole('heading', { level: 1 }) at checkout/payments/saved-card.spec.ts:142");
  await expect(clusters.locator('.signal').first()).toHaveAttribute('title', 'Since 6 Aug at a1b2c3d4');
  expect(await clusters.locator('.spark').evaluateAll((sparks) => sparks.map((s) => s.getAttribute('aria-label')))).toEqual([
    ...[2, 2, 2, 3, 2, 2].map((n) => `Tests in this cluster per run: 0, 0, 0, 0, 0, 0, ${n}, ${n}, ${n}, ${n}`),
    'Tests in this cluster per run: 0, 0, 0, 0, 0, 0, 0, 0, 0, 1',
  ]);
  const resolved = page.locator('.panel', { has: page.getByRole('heading', { name: 'Resolved clusters' }) });
  await expect(resolved.locator('.lines__label')).toHaveText(['homepage loads and displays heading', 'homepage loads successfully']);
  await expect(resolved.locator('.lines__value')).toHaveText(['cluster c0ffee01', 'cluster c0ffee01']);
});

test('a cluster names the commit it last passed at, and a new failure links its commits and lists the files changed', async ({ page }) => {
  const compare = `https://github.com/acme/shop/compare/${'9f8e7d6c'.repeat(5)}...${'a1b2c3d4'.repeat(5)}`;
  await page.goto(url('screen=insights&mode=light&commits=on'));
  const clusters = page.locator('.panel', { has: page.getByRole('heading', { name: 'Failure clusters' }) });
  await expect(clusters.locator('.signal').first()).toHaveAttribute('title', 'Since 6 Aug at a1b2c3d4, last passed at 9f8e7d6c');

  await page.goto(url('mode=light&commits=on', `#/q/failures?test=${encodeURIComponent('[Desktop Chrome] demo.spec.ts::broken login - element not found')}`));
  const detail = page.getByRole('article', { name: 'Test detail' });
  const range = detail.getByRole('link', { name: '9f8e7d6c..a1b2c3d4' });
  await expect(range).toHaveAttribute('href', compare);
  await expect(range).toHaveAttribute('title', 'Last passed at 9f8e7d6c, first failed at a1b2c3d4');
  await expect(detail.locator('details').filter({ hasText: /^Suspects/ }).locator('li')).toHaveText(['src/login/form.tsx', 'tests/demo.spec.ts']);
});

test('History shows the flakiness interval, or insufficient history below 5 runs', async ({ page }) => {
  const flakiness = page.locator('.history .statline > span', { hasText: 'Flakiness' });
  await page.goto(url('screen=flaky&mode=light'));
  await page.getByRole('treeitem').filter({ hasText: /Desktop Chrome.*flaky behavior - random failure/ }).click();
  await expect(flakiness).toHaveText('Flakiness 64% 35–85% over 11 runs');

  await page.addInitScript(() => {
    let value: unknown;
    Object.defineProperty(window, '__SMART_DATA__', {
      configurable: true,
      get: () => value,
      set: (d: { tests: Array<Record<string, unknown>> }) => {
        const flaky = d.tests.find((t) => t.testId === '[Desktop Chrome] demo.spec.ts::flaky behavior - random failure')!;
        Object.assign(flaky, { flakinessScore: 0.33, flakinessStatus: 'insufficient-history', flakinessRuns: 3, flakinessInterval: [0.06, 0.79] });
        value = d;
      },
    });
  });
  await page.reload();
  await expect(flakiness).toHaveText('Flakiness insufficient history 3 of 5 runs');
});

test('Steps marks a step that ran slower than the median of its passing runs', async ({ page }) => {
  const id = '[Desktop Chrome] demo.spec.ts::documentation link works';
  await page.addInitScript((testId) => {
    let value: unknown;
    Object.defineProperty(window, '__SMART_DATA__', {
      configurable: true,
      get: () => value,
      set: (d: { tests: Array<Record<string, unknown>> }) => {
        d.tests.find((t) => t.testId === testId)!.stepTrends = [{ title: 'Navigate to Playwright homepage', median: 148, current: 459, ratio: 3.1 }];
        value = d;
      },
    });
  }, id);
  await page.goto(url('mode=light', `#/q/all?test=${encodeURIComponent(id)}`));
  const trends = page.locator('.steps .signal');
  await expect(trends).toHaveText(['3.1× slower']);
  await expect(trends).toHaveAttribute('title', 'Median 148ms in passing runs');
  await expect(page.locator('.step', { has: page.locator('.signal') }).locator('.step__title')).toHaveText('Navigate to Playwright homepage');
});

test('History labels the baseline duration as the median of passing runs', async ({ page }) => {
  await page.goto(url('screen=flaky&mode=light'));
  await page.getByRole('treeitem').filter({ hasText: /Desktop Chrome.*flaky behavior - random failure/ }).click();
  await expect(page.locator('.history .statline > span').nth(1)).toHaveText('Median 737ms');
});

test('the retry comparison appears for a test that failed and then passed, and not for one that always failed', async ({ page }) => {
  await page.goto(url('screen=flaky&mode=light'));
  await page.getByRole('treeitem').filter({ hasText: /Desktop Chrome.*flaky behavior - random failure/ }).click();
  await expect(page.getByRole('table', { name: 'Steps by attempt' })).toBeVisible();
  await page.goto(url('screen=failures&mode=light'));
  await expect(page.getByRole('heading', { level: 2 })).toContainText('pays with a saved card');
  await expect(page.getByRole('table', { name: 'Steps by attempt' })).toHaveCount(0);
});

test('the retry comparison pairs steps by title path, so a step only the passing attempt ran marks only that row', async ({ page }) => {
  await page.addInitScript(() => {
    let value: unknown;
    Object.defineProperty(window, '__SMART_DATA__', {
      configurable: true,
      get: () => value,
      set: (d: { tests: Array<{ testId: string; attempts?: Array<{ duration: number; steps: unknown[] }> }> }) => {
        const flaky = d.tests.find((t) => t.testId === '[Desktop Chrome] demo.spec.ts::flaky behavior - random failure')!;
        const step = (title: string, duration: number, parent?: number) => ({ title, duration, category: 'test.step', ...(parent !== undefined && { parent, depth: 1 }) });
        Object.assign(flaky.attempts![0], { duration: 4800, steps: [step('open shop', 500), step('log in', 800), step('checkout', 450), step('pay', 400, 2)] });
        Object.assign(flaky.attempts![1], { duration: 2300, steps: [step('open shop', 500), step('accept cookies', 100), step('log in', 800), step('checkout', 450), step('pay', 400, 3)] });
        value = d;
      },
    });
  });
  await page.goto(url('screen=flaky&mode=light'));
  await page.getByRole('treeitem').filter({ hasText: /Desktop Chrome.*flaky behavior - random failure/ }).click();
  const rows = page.getByRole('table', { name: 'Steps by attempt' }).getByRole('row').filter({ has: page.getByRole('cell') });
  const marked = await rows.evaluateAll((rs) => rs.map((r) => [[...r.querySelectorAll('[role=cell]')].map((c) => c.textContent), r.hasAttribute('data-differs')]));
  expect(marked).toEqual([
    [['open shop 500ms', 'open shop 500ms'], false],
    [['(no step)', 'accept cookies 100ms'], true],
    [['log in 800ms', 'log in 800ms'], false],
    [['checkout 450ms', 'checkout 450ms'], false],
    [['pay 400ms', 'pay 400ms'], false],
  ]);
  const indents = await rows.evaluateAll((rs) => rs.map((r) => getComputedStyle(r.querySelector('[role=cell]:last-child')!).paddingLeft));
  expect(indents).toEqual(['12px', '12px', '12px', '12px', '24px']);
  await expect(page.getByRole('article', { name: 'Test detail' }).locator('.attempts__summary')).toHaveText('Attempt 1 failed after 4.8s; attempt 2 passed in 2.3s');
});

test('for test.fail(), the retry comparison puts the attempt that passed first, against the one that failed as expected', async ({ page }) => {
  await page.addInitScript(() => {
    let value: unknown;
    Object.defineProperty(window, '__SMART_DATA__', {
      configurable: true,
      get: () => value,
      set: (d: { tests: Array<{ testId: string; expectedStatus?: string; attempts?: Array<{ status: string; duration: number; steps: unknown[] }> }> }) => {
        const flaky = d.tests.find((t) => t.testId === '[Desktop Chrome] demo.spec.ts::flaky behavior - random failure')!;
        const step = (title: string, duration: number, failed?: boolean) => ({ title, duration, category: 'test.step', ...(failed && { failed }) });
        flaky.expectedStatus = 'failed';
        Object.assign(flaky.attempts![0], { status: 'passed', duration: 1200, steps: [step('open shop', 500)] });
        Object.assign(flaky.attempts![1], { status: 'failed', duration: 900, steps: [step('open shop', 500), step('pay', 300, true)] });
        value = d;
      },
    });
  });
  await page.goto(url('screen=flaky&mode=light'));
  await page.getByRole('treeitem').filter({ hasText: /Desktop Chrome.*flaky behavior - random failure/ }).click();
  await expect(page.getByRole('table', { name: 'Steps by attempt' }).getByRole('columnheader')).toHaveText(['Attempt 1 (passed)', 'Attempt 2 (failed)']);
  await expect(page.getByRole('article', { name: 'Test detail' }).locator('.attempts__summary')).toHaveText('Attempt 1 passed after 1.2s; attempt 2 failed in 900ms');
});

test('a failed attempt shows its own screenshot and trace in the Attempts section', async ({ page }) => {
  await page.addInitScript(() => {
    let value: unknown;
    Object.defineProperty(window, '__SMART_DATA__', {
      configurable: true,
      get: () => value,
      set: (d: { tests: Array<{ testId: string; attempts?: Array<{ attachments?: object }> }> }) => {
        const flaky = d.tests.find((t) => t.testId === '[Desktop Chrome] demo.spec.ts::flaky behavior - random failure')!;
        flaky.attempts![0].attachments = { screenshots: ['data:image/png;base64,iVBORw0KGgo='], videos: [], traces: ['./traces/flaky-attempt-1-trace-0.zip'] };
        value = d;
      },
    });
  });
  await page.goto(url('screen=flaky&mode=light'));
  await page.getByRole('treeitem').filter({ hasText: /Desktop Chrome.*flaky behavior - random failure/ }).click();
  const evidence = page.getByRole('group', { name: 'Attempt 1 attachments' });
  await expect(evidence.getByRole('button', { name: 'Open Screenshot 1' })).toBeVisible();
  expect(await evidence.getByRole('link', { name: 'Download' }).getAttribute('href')).toBe('./traces/flaky-attempt-1-trace-0.zip');
  await expect(page.getByRole('group', { name: /^Attempt \d+ attachments$/ })).toHaveCount(1);
});

const SAVED_CARD = `screen=failures&mode=light&test=${encodeURIComponent('synthetic::saved-card')}`;
const PNG = { expected: 'data:image/png;base64,ZXhwZWN0ZWQ=', actual: 'data:image/png;base64,YWN0dWFs', diff: 'data:image/png;base64,ZGlmZg==' };
const withSnapshots = (page: import('@playwright/test').Page, snapshots: object[]) =>
  page.addInitScript((list) => {
    let value: unknown;
    Object.defineProperty(window, '__SMART_DATA__', {
      configurable: true,
      get: () => value,
      set: (d: { tests: Array<{ testId: string; attachments: { snapshots?: object[] } }> }) => {
        d.tests.find((t) => t.testId === 'synthetic::saved-card')!.attachments.snapshots = list;
        value = d;
      },
    });
  }, snapshots);

test('a failed image assertion shows its diff, actual and expected images, one at a time or side by side', async ({ page }) => {
  await withSnapshots(page, [{ name: 'banner.png', ...PNG }]);
  await page.goto(url(SAVED_CARD));
  const snapshot = page.getByRole('article', { name: 'Test detail' }).getByRole('figure', { name: 'banner.png' });
  const tabs = snapshot.getByRole('tablist', { name: 'banner.png view' }).getByRole('tab');
  const shown = () => snapshot.getByRole('button', { name: /^Open / }).evaluateAll((buttons) => buttons.map((b) => [b.getAttribute('aria-label'), b.querySelector('img')!.getAttribute('src')]));

  await expect(tabs).toHaveText(['Diff', 'Actual', 'Expected', 'Side by side']);
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  expect(await shown()).toEqual([['Open banner.png, diff', PNG.diff]]);
  await tabs.nth(1).click();
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  expect(await shown()).toEqual([['Open banner.png, actual', PNG.actual]]);
  await tabs.nth(2).click();
  await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
  expect(await shown()).toEqual([['Open banner.png, expected', PNG.expected]]);
  await tabs.nth(3).click();
  await expect(tabs.nth(3)).toHaveAttribute('aria-selected', 'true');
  expect(await shown()).toEqual([
    ['Open banner.png, expected', PNG.expected],
    ['Open banner.png, actual', PNG.actual],
  ]);

  await snapshot.getByRole('button', { name: 'Open banner.png, actual' }).click();
  await expect(page.getByRole('dialog', { name: 'banner.png, actual' }).getByRole('img')).toHaveAttribute('src', PNG.actual);
});

test('a snapshot with no baseline shows the actual image and no view switch', async ({ page }) => {
  await withSnapshots(page, [{ name: 'new.png', actual: PNG.actual }]);
  await page.goto(url(SAVED_CARD));
  const snapshot = page.getByRole('article', { name: 'Test detail' }).getByRole('figure', { name: 'new.png' });

  await expect(snapshot.getByRole('button', { name: 'Open new.png, actual' }).locator('img')).toHaveAttribute('src', PNG.actual);
  await expect(snapshot.getByRole('tablist')).toHaveCount(0);
});

test('the gallery shows one tile for a snapshot, with its diff image', async ({ page }) => {
  await withSnapshots(page, [{ name: 'banner.png', ...PNG }]);
  await page.goto(url('screen=gallery&mode=light'));
  const tile = page.getByRole('button', { name: /^Open snapshot banner\.png for pays with a saved card/ });

  await expect(tile.locator('img')).toHaveAttribute('src', PNG.diff);
  await expect(page.locator(`img[src="${PNG.actual}"], img[src="${PNG.expected}"]`)).toHaveCount(0);
});

test('the specimen has a snapshot, so the gallery and axe screens cover one', async ({ page }) => {
  await page.goto(url('screen=gallery&mode=light'));
  await expect(page.getByRole('button', { name: /^Open snapshot order-total\.png for pays with a saved card/ })).toBeVisible();
});

test('each reliability row header holds the link to its test', async ({ page }) => {
  await page.goto(url('screen=history&tab=heatmap&mode=light'));
  const header = page.getByRole('table', { name: /^Outcome of each unstable test/ }).getByRole('rowheader').filter({ hasText: 'pays with a saved card' });
  await header.getByRole('link').click();
  await expect(page).toHaveURL(/#\/q\/all.*synthetic/);
});

test('the quarantine panel shows a threshold only when the report has one', async ({ page }) => {
  await page.addInitScript(() => {
    let value: unknown;
    Object.defineProperty(window, '__SMART_DATA__', {
      configurable: true,
      get: () => value,
      set: (d: { quarantine?: object }) => {
        d.quarantine = { entries: [] };
        value = d;
      },
    });
  });
  await page.goto(url('screen=insights&mode=light'));
  const head = page.getByRole('heading', { name: 'Quarantine', exact: true }).locator('..');
  await expect(head).toHaveText('Quarantine');
});

const withAttemptDiff = (page: import('@playwright/test').Page, attemptDiff: object) =>
  page.addInitScript((diff) => {
    let value: unknown;
    Object.defineProperty(window, '__SMART_DATA__', {
      configurable: true,
      get: () => value,
      set: (d: { tests: Array<{ testId: string; attemptDiff?: object }> }) => {
        d.tests.find((t) => t.testId === '[Desktop Chrome] demo.spec.ts::flaky behavior - random failure')!.attemptDiff = diff;
        value = d;
      },
    });
  }, attemptDiff);

test('the Attempts section lists the requests and console errors that differ between the traces of the two attempts', async ({ page }) => {
  await withAttemptDiff(page, {
    failed: 0,
    passed: 1,
    network: [
      { method: 'GET', url: 'http://shop.test/api/cart', failed: 500, passed: 200 },
      { method: 'GET', url: 'http://shop.test/api/promo', passed: 200 },
    ],
    console: [{ level: 'error', text: 'cart failed: 500' }],
  });
  await page.goto(url('screen=flaky&mode=light'));
  await page.getByRole('treeitem').filter({ hasText: /Desktop Chrome.*flaky behavior - random failure/ }).click();
  const rows = page.getByRole('table', { name: 'Requests by attempt' }).getByRole('row');
  expect(await rows.evaluateAll((rs) => rs.map((r) => [...r.children].map((c) => c.textContent)))).toEqual([
    ['Request', 'Attempt 1', 'Attempt 2'],
    ['GET http://shop.test/api/cart', '500', '200'],
    ['GET http://shop.test/api/promo', 'not sent', '200'],
  ]);
  await expect(page.getByRole('list', { name: 'Console errors and warnings only in attempt 1' }).getByRole('listitem')).toHaveText(['errorcart failed: 500']);
});

test('the Attempts section names the attempt that has no trace and the trace setting that records one', async ({ page }) => {
  await withAttemptDiff(page, { failed: 0, passed: 1, missingTrace: [1] });
  await page.goto(url('screen=flaky&mode=light'));
  await page.getByRole('treeitem').filter({ hasText: /Desktop Chrome.*flaky behavior - random failure/ }).click();
  await expect(page.getByRole('article', { name: 'Test detail' }).getByText(/no trace/)).toHaveText(
    "Attempt 2 has no trace, so the requests and console messages of attempt 1 and attempt 2 cannot be compared. Set trace: 'on' in the Playwright config to record a trace of every attempt.",
  );
});

test('views and tabs for features that are off cannot be opened by URL or shortcut', async ({ page }) => {
  await page.goto(url('screen=insights&mode=light&off=gallery,trends,comparison', '#/gallery'));
  await expect(page).toHaveURL(/#\/insights$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Insights' })).toBeVisible();

  await page.keyboard.press('5');
  await expect(page).toHaveURL(/#\/insights$/);
  await page.keyboard.press('4');
  await expect(page).toHaveURL(/#\/history\/heatmap$/);
  await expect(page.getByRole('tab')).toHaveText(['Reliability']);

  await page.goto(url('screen=insights&mode=light&off=gallery,trends,comparison', '#/history/compare'));
  await expect(page).toHaveURL(/#\/history\/heatmap$/);

  await page.keyboard.press('?');
  await expect(page.getByRole('dialog').getByText(/^Failures, All tests, Insights, History/)).toHaveText('Failures, All tests, Insights, History');
});

test('export menu links reach the files next to the report, whatever the report is called', async ({ page }) => {
  await page.goto(url('screen=insights&mode=light&exports=junit,pdf,pdfFull&base=' + encodeURIComponent('smart #1 report')));
  await page.getByRole('button', { name: 'Export' }).click();
  const menu = page.getByRole('menu', { name: 'Export' });
  // exportPdfFull writes one PDF, so the executive variants are not offered.
  await expect(menu.getByRole('menuitem').filter({ hasText: /PDF/ })).toHaveText(['PDF report']);
  await page.evaluate(() => {
    window.open = (u?: string | URL) => ((window as unknown as { opened: string }).opened = new URL(String(u), location.href).href, null);
  });
  await menu.getByRole('menuitem', { name: 'JUnit XML' }).click();
  expect(await page.evaluate(() => (window as unknown as { opened: string }).opened)).toMatch(/\/smart%20%231%20report-junit\.xml$/);
});

test('the network section counts every request in the trace, not just the ones kept', async ({ page }) => {
  await page.goto(url('screen=failures&mode=light'));
  const detail = page.getByRole('article', { name: 'Test detail' });
  await expect(detail.locator('summary').filter({ hasText: /^Network/ })).toHaveText(/Network\s*12 requests, 5 shown · 1 failed/);
});

test('AI panels say AI is off when it was switched off, rather than not configured', async ({ page }) => {
  await page.goto(url('screen=insights&mode=light&ai=off'));
  await expect(page.locator('.panel').filter({ hasText: 'AI summary' }).locator('.panel__empty')).toHaveText('AI is off for this run (enableAIRecommendations or enableAISuiteHealth is false).');
  await page.goto(url('mode=light&ai=off', `#/q/failures?test=${encodeURIComponent('[Desktop Chrome] demo.spec.ts::broken login - element not found')}`));
  await expect(page.getByRole('article', { name: 'Test detail' }).locator('details').filter({ hasText: /^AI analysis/ }).locator('p.muted')).toHaveText(
    'AI analysis is off for this run (enableAIRecommendations is false). Copy AI prompt gives you the prompt to use elsewhere.',
  );
});

test('attachment links survive a # or % in the file name', async ({ page }) => {
  // Change the data as the preview assigns it, before the app reads it.
  await page.addInitScript(() => {
    let value: unknown;
    Object.defineProperty(window, '__SMART_DATA__', {
      configurable: true,
      get: () => value,
      set: (d: { tests: Array<{ attachments?: { traces: string[] } }> }) => {
        d.tests[0].attachments!.traces = ['./traces/pays #1 at 100%-trace-0.zip'];
        value = d;
      },
    });
  });
  await page.goto(url('screen=failures&mode=light'));
  const download = page.getByRole('article', { name: 'Test detail' }).getByRole('link', { name: 'Download' });
  expect(await download.getAttribute('href')).toBe('./traces/pays%20%231%20at%20100%25-trace-0.zip');
});

test('the Compare tab lists tests that did not run in the baseline run in their own group', async ({ page }) => {
  await page.goto(url('mode=light', '#/history/compare'));
  const tree = page.getByRole('tree', { name: 'Changes since the baseline run' });
  await expect(tree.getByRole('treeitem', { level: 1 })).toHaveText([
    /^New failures\s*0$/,
    /^New flaky tests\s*1$/,
    /^Performance regressions\s*3$/,
    /^Fixed\s*0$/,
    /^Performance improvements\s*1$/,
    /^New tests\s*0$/,
    /^Not in baseline run\s*2$/,
  ]);
  await expect(tree.getByRole('treeitem', { level: 2 }).last()).toContainText('homepage loads and displays heading');
});

test('the Compare tab names the branch and commit of the baseline run', async ({ page }) => {
  await page.addInitScript(() => {
    let value: unknown;
    Object.defineProperty(window, '__SMART_DATA__', {
      configurable: true,
      get: () => value,
      set: (d: { comparison: { baselineRun: Record<string, unknown> } }) => {
        d.comparison.baselineRun.ciInfo = { provider: 'github', branch: 'main', commit: 'abc12345' };
        value = d;
      },
    });
  });
  await page.goto(url('mode=light', '#/history/compare'));
  await expect(page.locator('.compare__base')).toHaveText('Baseline: run of 1 Sept, 10:34 on main @ abc12345');
});

test('the Quality gate panel names a rule by its id or scope, and marks a breached warn rule as a warning', async ({ page }) => {
  await page.goto(url('screen=insights&mode=light&gates=scoped'));
  const panel = page.locator('.panel').filter({ has: page.getByRole('heading', { name: 'Quality gate' }) });
  await expect(panel.locator('.lines__item')).toHaveText([
    /^critical paths\s*90% \/ ≥ 100%$/,
    /^Max flaky rate \(project chromium\) \(warning\)\s*50% \/ ≤ 2%$/,
  ]);
  await expect(panel.getByRole('img')).toHaveAccessibleName('failed');
});

test('the Failed card counts what noNewFailures counts: new failures, failing new tests, and failures not in the baseline run', async ({ page }) => {
  // One failing test that is not yet a new failure or not in the baseline run becomes a new test, with no history.
  await page.addInitScript(() => {
    let value: unknown;
    type Data = { tests: Array<{ testId: string; outcome?: string; signals: string[] }>; comparison: { changes: Record<string, string[]> } };
    Object.defineProperty(window, '__SMART_DATA__', {
      configurable: true,
      get: () => value,
      set: (d: Data) => {
        const { notInBaseline } = d.comparison.changes;
        const failing = d.tests.find((t) => t.outcome === 'unexpected' && !t.signals.includes('new-failure') && !notInBaseline.includes(t.testId));
        d.comparison.changes.newTests = [failing!.testId];
        value = d;
      },
    });
  });
  await page.goto(url('screen=insights&mode=light'));
  // The fixture's not-in-baseline group holds one failing and one passing test.
  await expect(page.getByRole('main').getByRole('link', { name: /^Failed/ })).toHaveText(/^Failed\s*14\s*2 new, 1 not in baseline$/);
});

test('Matrix lists the tests whose outcome differs between the projects they ran in', async ({ page }) => {
  await page.addInitScript(() => {
    let value: unknown;
    type Data = { tests: Array<Record<string, unknown>> };
    Object.defineProperty(window, '__SMART_DATA__', {
      configurable: true,
      get: () => value,
      set: (d: Data) => {
        const passing = d.tests.find((t) => t.outcome === 'expected')!;
        const make = (title: string, project: string, passed = true) => ({
          ...passing, testId: `[${project}] m.spec.ts::${title}`, title, project, status: passed ? 'passed' : 'failed', outcome: passed ? 'expected' : 'unexpected',
        });
        d.tests = [
          make('runs in one project', 'chromium'),
          make('same outcome', 'chromium'), make('same outcome', 'firefox'),
          make('fails in firefox', 'chromium'), make('fails in firefox', 'firefox', false),
          make('mobile only', 'webkit'),
        ];
        value = d;
      },
    });
  });
  await page.goto(url('mode=light', '#/matrix'));
  const table = page.getByRole('table', { name: /^Outcome of each test in each project/ });
  await expect(table.getByRole('rowheader')).toHaveText([/fails in firefox$/]);
  await expect(table.getByRole('cell').getByRole('link')).toHaveCount(2);
  await expect(table.getByRole('cell', { name: 'webkit: did not run' })).toHaveCount(1);
});

test('metadata columns line up under their headers, and a test without values has empty cells', async ({ page }) => {
  await page.goto(url('mode=light&columns=team,build', '#/q/all'));
  const headers = page.locator('.columns .row__cell');
  await expect(headers).toHaveText(['team', 'build']);
  const row = page.getByRole('treeitem').filter({ hasText: 'pays with a saved card' }).first();
  await expect(row.locator('.row__cell')).toHaveText(['search', '412']);
  await expect(page.locator('.row', { has: page.locator('.row__cell:empty') }).first().locator('.row__cell')).toHaveText(['', '']);
  for (const i of [0, 1]) {
    const [head, cell] = [await headers.nth(i).boundingBox(), await row.locator('.row__cell').nth(i).boundingBox()];
    expect(cell!.x).toBe(head!.x);
    expect(cell!.width).toBe(head!.width);
  }
});

test('the Failures queue shows the whole New or Recurring label of each cluster', async ({ page }) => {
  await page.goto(url('screen=failures&mode=light'));
  const groups = page.getByRole('tree', { name: 'Failures' }).locator('.group');
  const labels = groups.locator('.signal');
  await expect(labels).toHaveText(['New', ...Array(6).fill('Recurring, 4 runs')]);
  await expect(labels.nth(1)).toHaveAttribute('title', 'Since 6 Aug at a1b2c3d4');
  const cut = await groups.evaluateAll((gs) =>
    gs.filter((g) => [...g.querySelectorAll('.signal, .group__meta')].some((e) => e.scrollWidth > e.clientWidth || e.getBoundingClientRect().right > g.getBoundingClientRect().right)).length);
  expect(cut).toBe(0);
});

test('a known failure cluster is labelled in the list, the top bar, Insights and the detail, and signal:known finds its tests', async ({ page }) => {
  await page.addInitScript(() => {
    let value: unknown;
    type Data = { tests: Array<{ testId: string; signals: string[]; known?: object }>; clusters: Array<{ testIds: string[]; known?: object }> };
    Object.defineProperty(window, '__SMART_DATA__', {
      configurable: true,
      get: () => value,
      set: (d: Data) => {
        const known = { ticket: 'QA-7', reason: 'payments sandbox is down', expiresAt: '2999-01-01' };
        d.clusters[0].known = known;
        for (const t of d.tests.filter((t) => d.clusters[0].testIds.includes(t.testId))) Object.assign(t, { known, signals: [...t.signals, 'known'] });
        value = d;
      },
    });
  });
  await page.goto(url('screen=failures&mode=light'));
  const tree = page.getByRole('tree', { name: 'Failures' });
  await expect(tree.locator('.group__meta')).toHaveText(['assertion', 'locator', 'locator', 'locator', 'locator', 'locator · Known · QA-7', 'assertion']);
  await expect(tree.locator('.group', { has: page.locator('.group__meta', { hasText: 'Known' }) }).locator('.group__count')).toHaveText('2');
  await expect(page.getByLabel('Run result')).toContainText('14 failed, 2 known');

  await page.goto(url('mode=light', `#/q/failures?q=${encodeURIComponent('signal:known')}`));
  await expect(page.locator('.pane__count')).toHaveText('2');
  await expect(tree.getByRole('treeitem').locator('.signal')).toHaveText(['Recurring, 4 runs', 'Known', 'Known']);
  await tree.getByRole('treeitem', { level: 2 }).first().click();
  const label = page.getByRole('article', { name: 'Test detail' }).locator('.signal', { hasText: 'Known' });
  await expect(label).toHaveText('Known failure · QA-7');
  await expect(label).toHaveAttribute('title', 'payments sandbox is down. Expires 2999-01-01');

  await page.goto(url('screen=insights&mode=light'));
  const clusters = page.locator('.panel', { has: page.getByRole('heading', { name: 'Failure clusters' }) });
  await expect(clusters.locator('.lines__item').first().locator('.signal')).toHaveText(['Recurring, 4 runs', 'Known']);
  await expect(clusters.locator('.panel__meta')).toHaveText('7 clusters, 1 known');
});

test('Copy known-failure entry copies an entry for the cluster of the selected test', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(url('screen=failures&mode=light'));
  await page.getByRole('button', { name: 'Copy known-failure entry' }).click();
  await expect(page.getByRole('status')).toHaveText('Known-failure entry copied');
  const clusterId = await page.evaluate(() => {
    const d = (window as unknown as { __SMART_DATA__: { tests: Array<{ title: string; clusterId?: string }> } }).__SMART_DATA__;
    return d.tests.find((t) => t.title.startsWith('pays with a saved card'))!.clusterId;
  });
  expect(clusterId).toMatch(/\S/);
  expect(JSON.parse(await page.evaluate(() => navigator.clipboard.readText()))).toEqual({ clusterId, ticket: '', reason: '' });
});

test('category: filters the list, and grouping by category shows the groups', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 4000 });
  await page.goto(url('mode=light', '#/q/all?q=category%3Alocator'));
  await expect(page.locator('.pane__count')).toHaveText('11');
  await page.goto(url('mode=light', '#/q/failures?g=category'));
  await expect(page.locator('.group__label')).toHaveText(['assertion', 'locator']);
  await expect(page.locator('.group__count')).toHaveText(['3', '11']);
});

const withCustomAttachments = (page: import('@playwright/test').Page, custom: object[]) =>
  page.addInitScript((list) => {
    let value: unknown;
    Object.defineProperty(window, '__SMART_DATA__', {
      configurable: true,
      get: () => value,
      set: (d: { tests: Array<{ testId: string; attachments?: { custom: object[] } }> }) => {
        d.tests.find((t) => t.testId === 'synthetic::saved-card')!.attachments!.custom = list;
        value = d;
      },
    });
  }, custom);

test('a text attachment opens as a preview: Markdown renders, a script in it stays text, and JSON is pretty-printed when that changes no value', async ({ page }) => {
  const b64 = (s: string) => Buffer.from(s).toString('base64');
  const markdown = '# Run notes\r\n\r\n- first item\r\n- second item\r\n\r\n<script>window.__injected = true</script>';
  const lossy = '{"id":12345678901234567890,"rate":1.0}';
  await withCustomAttachments(page, [
    { name: 'notes.md', contentType: 'text/markdown', body: b64(markdown), text: markdown },
    { name: 'response.json', contentType: 'application/json; charset=utf-8', body: b64('{"id":7,"tags":["a"]}'), text: '{"id":7,"tags":["a"]}' },
    { name: 'rows.csv', contentType: 'text/csv', path: './rows.csv', text: 'id,name\n1,**Ada**' },
    { name: 'ids.json', contentType: 'application/json', path: './ids.json', text: lossy },
  ]);
  await page.goto(url('mode=light', `#/q/failures?test=${encodeURIComponent('synthetic::saved-card')}`));
  const previews = page.locator('.attachments .preview');
  await expect(previews.locator('summary')).toHaveText(['notes.md', 'response.json', 'rows.csv', 'ids.json']);
  await expect(previews.locator('.md, pre')).toHaveCount(0);

  await previews.nth(0).locator('summary').click();
  await expect(previews.nth(0).locator('.md__heading')).toHaveText('Run notes');
  await expect(previews.nth(0).getByRole('listitem')).toHaveText(['first item', 'second item']);
  await expect(previews.nth(0).locator('.md')).toContainText('<script>window.__injected = true</script>');
  expect(await previews.nth(0).locator('script').count()).toBe(0);
  expect(await page.evaluate(() => (window as { __injected?: boolean }).__injected)).toBeUndefined();

  await previews.nth(1).locator('summary').click();
  expect(await previews.nth(1).locator('pre').textContent()).toBe('{\n  "id": 7,\n  "tags": [\n    "a"\n  ]\n}');

  await previews.nth(2).locator('summary').click();
  expect(await previews.nth(2).locator('pre').textContent()).toBe('id,name\n1,**Ada**');

  await previews.nth(3).locator('summary').click();
  expect(await previews.nth(3).locator('pre').textContent()).toBe(lossy);
});

test('an attachment without text keeps the download link and shows no preview', async ({ page }) => {
  await withCustomAttachments(page, [
    { name: 'bundle.zip', contentType: 'application/zip', body: 'UEsDBA==' },
    { name: 'big.log', contentType: 'text/plain', path: './logs/big.log' },
  ]);
  await page.goto(url('mode=light', `#/q/failures?test=${encodeURIComponent('synthetic::saved-card')}`));
  const links = page.locator('.attachments a.thumb');
  await expect(links).toHaveText(['bundle.zip', 'big.log']);
  expect(await links.evaluateAll((els) => els.map((a) => [a.getAttribute('href'), a.getAttribute('download')]))).toEqual([
    ['data:application/zip;base64,UEsDBA==', 'bundle.zip'],
    ['./logs/big.log', 'big.log'],
  ]);
  await expect(page.locator('.attachments .preview')).toHaveCount(0);
});
