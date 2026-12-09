import {test, expect} from './manual-grids.js';
import {readFileSync} from 'node:fs';
import {WankoDeck, BANK_FORMAT} from '../wanko.js';

const bank = JSON.parse(readFileSync(new URL('../wanko-bank.json', import.meta.url), 'utf8'));
const shadingOnly = {...bank, groups: bank.groups.filter(group => group[0].request.family === 'shading')};
const rulesOf = item => item.request.rules.map(rule => rule.id).sort().join(',');
const groupOf = item => bank.groups.findIndex(group => group.includes(item));

test('the deck changes rules for "next" and keeps them for "same" without repeats', () => {
  const deck = new WankoDeck(bank);
  let current = deck.pick(undefined);
  for (let i = 0; i < 40; i++) {
    const next = deck.pick(current);
    expect(rulesOf(next)).not.toBe(rulesOf(current));
    current = next;
  }
  const fresh = new WankoDeck(bank);
  current = fresh.pick(undefined);
  const group = bank.groups[groupOf(current)], served = new Set([current]);
  for (let i = 1; i < group.length; i++) {
    const next = fresh.pick(current, true);
    expect(groupOf(next)).toBe(groupOf(current));
    expect(served.has(next)).toBe(false);
    served.add(next); current = next;
  }
  // A finished round starts again but never repeats the current puzzle.
  expect(fresh.pick(current, true)).not.toBe(current);
  expect(() => new WankoDeck({format: BANK_FORMAT, groups: [bank.groups[0]]})).toThrow();
});

test('wanko-soba serves verified puzzles in a row on the play screen', async ({page}) => {
  await page.route('/wanko-bank.json', route => route.fulfill({json: shadingOnly}));
  await page.addInitScript(() => {Math.random = () => 0;});
  await page.goto('/'); await expect(page.locator('#generate')).toBeEnabled();
  await page.locator('#mode-play').click();
  await expect(page.locator('#wanko-bar')).toBeHidden();
  await page.locator('#wanko-begin').click();

  const first = shadingOnly.groups[0][0];
  await expect(page.locator('#wanko-bar')).toBeVisible();
  await expect(page.locator('#wanko-tally')).toContainText('1杯目');
  await expect(page.locator('#wanko-tally')).toContainText('完食 0杯');
  await expect(page.locator('#shape')).toHaveText(`${first.request.rows} × ${first.request.cols}`);
  await expect(page.locator('#generated-rules')).toBeVisible();

  // Solve it: the server checks the answer and the tally counts the bowl.
  const solution = first.record.solution.flat();
  for (let i = 0; i < solution.length; i++) {
    const cell = page.locator(`[data-cell-index="${i}"]`);
    if (await cell.isEnabled()) while (await cell.getAttribute('data-value') !== String(solution[i])) await cell.click();
  }
  await page.locator('#check').click();
  await expect(page.locator('#answer-status')).toHaveText(/正解です/);
  await expect(page.locator('#wanko-tally')).toContainText('完食 1杯');
  await expect(page.locator('#wanko-next')).toHaveClass(/ready/);
  await expect(page.locator('#wanko-next')).toBeFocused();

  // "Same rules" keeps the rule set and size; "next" changes the rules.
  await page.locator('#wanko-same').click();
  await expect(page.locator('#wanko-tally')).toContainText('2杯目');
  await expect(page.locator('#wanko-next')).not.toHaveClass(/ready/);
  await expect(page.locator('#answer-status')).toHaveText('');
  await expect(page.locator('#shape')).toHaveText(`${first.request.rows} × ${first.request.cols}`);
  const sameRules = await page.locator('#generated-rules-list strong').allTextContents();
  await page.locator('#reveal').click();
  await expect(page.locator('#wanko-status')).toHaveText(/完食に数えません/);
  await page.locator('#wanko-next').click();
  await expect(page.locator('#wanko-tally')).toContainText('3杯目');
  await expect(page.locator('#wanko-tally')).toContainText('完食 1杯');
  expect(await page.locator('#generated-rules-list strong').allTextContents()).not.toEqual(sameRules);

  // The create screen holds the served settings; changing one leaves the mode.
  await page.locator('#mode-create').click();
  await expect(page.locator('#rows')).toHaveValue(String(shadingOnly.groups[1][0].request.rows));
  await page.locator('#seed').fill('1');
  await page.locator('#mode-play').click();
  await expect(page.locator('#wanko-bar')).toBeHidden();
  await expect(page.locator('#play-empty')).toBeVisible();
});

test('every rule set in the bank opens through the real form', async ({page}) => {
  let groups;
  await page.route('/wanko-bank.json', route => route.fulfill({json: {...bank, groups}}));
  await page.addInitScript(() => {Math.random = () => 0;});
  for (const [i, group] of bank.groups.entries()) {
    groups = [group, bank.groups[(i + 1) % bank.groups.length]];
    await page.goto('/'); await expect(page.locator('#generate')).toBeEnabled();
    await page.locator('#mode-play').click();
    await page.locator('#wanko-begin').click();
    await expect(page.locator('#wanko-tally'), `group ${i}`).toContainText('1杯目');
    await expect(page.locator('#shape')).toHaveText(`${group[0].request.rows} × ${group[0].request.cols}`);
  }
});

test('a placement puzzle from the bank opens with its regions', async ({page}) => {
  const regions = {...bank, groups: bank.groups.filter(group => group[0].request.family === 'regions')};
  await page.route('/wanko-bank.json', route => route.fulfill({json: regions}));
  await page.goto('/'); await expect(page.locator('#generate')).toBeEnabled();
  await page.locator('#mode-play').click();
  await page.locator('#wanko-begin').click();
  await expect(page.locator('#wanko-tally')).toContainText('1杯目');
  await expect(page.locator('#board .region-board')).toBeVisible();
});

test('a broken bank leaves the play screen usable', async ({page}) => {
  await page.route('/wanko-bank.json', route => route.fulfill({json: {format: 'unknown'}}));
  await page.goto('/'); await expect(page.locator('#generate')).toBeEnabled();
  await page.locator('#mode-play').click();
  await page.locator('#wanko-begin').click();
  await expect(page.locator('#wanko-begin-status')).toBeVisible();
  await expect(page.locator('#wanko-begin-status')).toHaveText(/読み込めませんでした/);
  await expect(page.locator('#wanko-begin')).toBeEnabled();
});
