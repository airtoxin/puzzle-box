import {expect, test} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {WankoDeck} from '../wanko.js';

const bank = JSON.parse(readFileSync(new URL('../wanko-bank.json', import.meta.url), 'utf8'));

test('deck excludes the active puzzle and preserves the exact recipe on a reroll', () => {
  const deck = new WankoDeck(bank, () => 0);
  let current = deck.pick(undefined, false);
  const group = bank.groups.find(group => group.includes(current));
  deck.served(current);
  const seen = new Set([current]);
  for (let i = 1; i < group.length; i++) {
    const candidate = deck.pick(current, true);
    expect(group).toContain(candidate);
    expect(seen.has(candidate)).toBe(false);
    deck.served(candidate); seen.add(candidate); current = candidate;
  }
  expect(deck.pick(current, true)).not.toBe(current);
  expect(deck.pick(current, false).request.rules.map(rule => rule.id))
    .not.toEqual(current.request.rules.map(rule => rule.id));
});

test('mobile: reroll and skip while solving without calling generation', async ({page}) => {
  await page.setViewportSize({width:390, height:844});
  const failures = [];
  page.on('pageerror', error => failures.push(error.message));
  let generates = 0;
  page.on('request', req => {if (new URL(req.url()).pathname === '/api/generate') generates++;});
  await page.goto('/');
  const next = page.getByRole('button', {name:'次のパズル'});
  const reroll = page.getByRole('button', {name:'同じルールでもう一問'});
  await expect(reroll).not.toBeVisible();
  await expect(next).toBeInViewport();
  await next.click();
  await expect(reroll).toBeVisible();
  await expect(page.locator('#wanko-status')).toHaveText(/^[56] × [56]の新しい問題です。$/);
  const labels = page.locator('#wanko-label');
  const first = await labels.textContent();
  const size = await page.locator('#shape').textContent();
  const seed = await page.locator('#seed').inputValue();
  const firstInput = page.locator('#board .cell[data-value="-1"]').first();
  await firstInput.click();
  await expect(page.locator('#undo')).toBeEnabled();
  await reroll.click();
  await expect(labels).toHaveText(first);
  await expect(page.locator('#shape')).toHaveText(size);
  await expect(page.locator('#seed')).not.toHaveValue(seed);
  await expect(page.locator('#undo')).toBeDisabled();
  await next.click();
  await expect(labels).not.toHaveText(first);
  await expect(page.locator('#generated-rules-list > li')).toHaveCount(2);
  expect(generates).toBe(0);
  expect(failures).toEqual([]);
});

test('fixed cell styling keeps its glyph and dimensions aligned with entered cells', async ({page}) => {
  await page.setViewportSize({width:390, height:844});
  // Select the first verified bank board, regardless of the randomized deck.
  await page.addInitScript(() => { Math.random = () => 0; });
  await page.goto('/');
  await page.getByRole('button', {name:'次のパズル'}).click();
  const fixed = page.locator('#board .cell.fixed').first();
  await expect(fixed).toBeDisabled();
  await expect(fixed).toHaveAccessibleName(/固定ヒント/);
  const label = await page.locator('#board .cell[data-value="-1"]').first().getAttribute('aria-label');
  const cellPosition = label.split(':')[0];
  const enteredCell = page.locator(`#board .cell[aria-label^="${cellPosition}:"]`);
  await enteredCell.click();
  if (await fixed.getAttribute('data-value') === '1') await enteredCell.click();
  const measure = el => {
    const cs = getComputedStyle(el), bounds = el.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el);
    const glyph = range.getBoundingClientRect();
    return {glyph:el.textContent, height:bounds.height, width:bounds.width, border:cs.borderLeftWidth,
      inset:cs.boxShadow, dot:getComputedStyle(el, '::after').content,
      x:glyph.left + glyph.width / 2 - bounds.left,
      y:glyph.top + glyph.height / 2 - bounds.top};
  };
  const given = await fixed.evaluate(measure);
  const entered = await enteredCell.evaluate(measure);
  expect(given.dot).toBe('none');
  expect(given.inset).not.toBe('none');
  expect(entered.inset).toBe('none');
  expect(given.glyph).toBe(entered.glyph);
  expect(given.border).toBe(entered.border);
  expect(given.width).toBeCloseTo(entered.width, 0);
  expect(given.height).toBeCloseTo(entered.height, 0);
  expect(given.x).toBeCloseTo(entered.x, 0);
  expect(given.y).toBeCloseTo(entered.y, 0);
});
