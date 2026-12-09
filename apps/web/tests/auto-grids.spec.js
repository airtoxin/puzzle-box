import {test, expect} from '@playwright/test';

async function open(page, rows = 5, cols = 5) {
  await page.goto('/'); await expect(page.locator('#generate')).toBeEnabled();
  await page.getByLabel('行数', {exact: true}).fill(String(rows));
  await page.getByLabel('列数', {exact: true}).fill(String(cols));
  await page.getByLabel('黒マスの個数', {exact: true}).uncheck();
}
async function generate(page) {
  await expect(page.locator('#generate')).toBeEnabled();
  const response = page.waitForResponse('**/api/generate'); await page.locator('#generate').click();
  return (await response).json();
}
async function solve(page, data) {
  for (const [index, value] of data.record.solution.flat().entries()) {
    const cell = page.locator(`#board [data-cell-index="${index}"]`);
    if (await cell.isEnabled()) while (await cell.getAttribute('data-value') !== String(value)) await cell.click();
  }
  const checked = page.waitForResponse('**/api/check'); await page.locator('#check').click();
  expect(await (await checked).json()).toEqual({status: 'ok', correct: true});
}

test('choosing a number rule alone gives a puzzle with generated numbers', async ({page}) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await open(page);
  await page.getByLabel('黒マスを離す', {exact: true}).check();
  await page.getByLabel('数字から見える白マス数を固定', {exact: true}).check();
  const auto = page.getByLabel(/^見える白マス数をおまかせにする/);
  await expect(auto).toBeChecked();
  // Before generation there are no numbers to preview.
  await expect(page.locator('#board .cell')).toHaveCount(25);
  await expect(page.locator('.sight-number')).toHaveCount(0);
  const planned = page.waitForRequest('**/api/generate');
  const data = await generate(page);
  expect((await planned).postDataJSON().rules.find(rule => rule.id === 'white-visibility-counts').parameters.counts).toBe('auto');
  expect(data.status).toBe('ok'); expect(data.evidence).toMatchObject({unique: true, irreducible: true});
  const counts = data.request.rules.find(rule => rule.id === 'white-visibility-counts').parameters.counts;
  expect(counts).toEqual(data.plan.sight_counts);
  const shown = counts.flat().filter(n => n > 0).map(String);
  expect(shown.length).toBeGreaterThan(0);
  await expect(page.locator('.sight-number')).toHaveText(shown);
  await expect(page.locator('#plan-note')).toContainText('丸数字は見える白数');
  await solve(page, data);
  // The settings still say "auto": generating again makes new numbers.
  await page.locator('#mode-create').click();
  await expect(auto).toBeChecked();
  await page.getByLabel('Seed', {exact: true}).fill('77');
  const again = await generate(page);
  expect(again.status).toBe('ok');
  expect(again.request.rules.find(rule => rule.id === 'white-visibility-counts').parameters.counts).not.toEqual(counts);
  expect(errors).toEqual([]);
});

test('room rules get a layout made together with the answer, and the puzzle can be shared', async ({page, context}) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  await page.getByLabel('白マスをつなぐ', {exact: true}).check();
  await page.getByLabel('黒マスを離す', {exact: true}).check();
  await page.getByLabel('各部屋の黒数を固定', {exact: true}).check();
  await page.getByLabel('各部屋の黒マス数', {exact: true}).fill('1');
  await expect(page.getByLabel(/^部屋配置をおまかせにする/)).toBeChecked();
  await expect(page.locator('#board [data-room]')).toHaveCount(0);
  const data = await generate(page);
  expect(data.status).toBe('ok');
  const rooms = data.plan.rooms, labels = new Set(rooms.flat());
  expect(labels.size).toBeGreaterThan(1);
  for (const label of labels) {
    expect(rooms.flat().filter((room, index) => room === label && data.record.solution.flat()[index] === 1)).toHaveLength(1);
    await expect(page.locator(`#board [data-room="${label}"]`)).toHaveCount(rooms.flat().filter(room => room === label).length);
  }
  // A shared puzzle carries the generated rooms, not the word "auto".
  await page.locator('#share-puzzle').click();
  const url = await page.locator('#puzzle-url').inputValue();
  const other = await context.newPage();
  const restored = other.waitForResponse('**/api/restore');
  await other.goto(url);
  const result = await (await restored).json();
  expect(result.status).toBe('ok'); expect(result.plan.rooms).toEqual(rooms);
  await expect(other.locator('#board [data-room]')).toHaveCount(25);
  await other.locator('#mode-create').click();
  await expect(other.getByLabel(/^部屋配置をおまかせにする/)).not.toBeChecked();
  await expect(other.getByLabel('部屋配置（同じ数字が同じ部屋）', {exact: true})).toHaveValue(rooms.map(row => row.join(' ')).join('\n'));
  await other.locator('#mode-play').click();
  await solve(other, data);
  expect(errors).toEqual([]);
});

test('typing a grid switches it to hand input, and shared settings keep either choice', async ({page}) => {
  await open(page, 2, 3);
  await page.getByLabel('数字の周囲の黒マス数を固定', {exact: true}).check();
  const auto = page.getByLabel(/^周囲の黒数をおまかせにする/);
  const field = page.getByLabel('周囲の黒数（. は数字なし、0も有効）', {exact: true});
  await expect(auto).toBeChecked();
  await field.fill('1 . .\n. . 1');
  await expect(auto).not.toBeChecked();
  await expect(page.locator('.neighbor-number')).toHaveText(['隣1', '隣1']);
  await expect(page.locator('#generate')).toBeEnabled();
  await page.locator('#share-settings').click();
  const typed = await page.locator('#share-url').inputValue();
  await auto.check();
  await expect(page.locator('.neighbor-number')).toHaveCount(0);
  await expect(page.locator('#generate')).toBeEnabled();
  await page.locator('#share-settings').click();
  const automatic = await page.locator('#share-url').inputValue();
  expect(automatic).not.toBe(typed);
  await page.goto(typed); await page.reload();
  await expect(page.locator('#share-status')).toHaveText('共有された設定を読み込みました。');
  await expect(auto).not.toBeChecked(); await expect(field).toHaveValue('1 . .\n. . 1');
  await page.goto(automatic); await page.reload();
  await expect(page.locator('#share-status')).toHaveText('共有された設定を読み込みました。');
  await expect(auto).toBeChecked();
});

test('rules that are the same constraint or never hold together explain themselves', async ({page}) => {
  await open(page, 4, 4);
  let plans = 0; page.on('request', request => {if (request.url().endsWith('/api/plan')) plans++;});
  await page.getByLabel('数字の周囲の黒マス数を固定', {exact: true}).check();
  await expect(page.locator('#generate')).toBeEnabled();
  await page.getByLabel('各部屋の隣接黒数にウソを1つだけ置く', {exact: true}).check();
  await expect(page.locator('#status')).toContainText('周囲の黒数を手入力してください');
  await expect(page.locator('#generate')).toBeDisabled();
  await page.getByLabel('数字の周囲の黒マス数を固定', {exact: true}).uncheck();
  await expect(page.locator('#generate')).toBeEnabled();
  // The same pair by its parameters: separated blacks are components of size one.
  await page.getByLabel('各部屋の隣接黒数にウソを1つだけ置く', {exact: true}).uncheck();
  await page.getByLabel('黒マスを離す', {exact: true}).check();
  await page.getByLabel('同色の連結成分のサイズを固定', {exact: true}).check();
  await page.getByLabel('各連結成分のマス数', {exact: true}).fill('1');
  await expect(page.locator('#status')).toContainText('は同じ制約です');
  await page.getByLabel('各連結成分のマス数', {exact: true}).fill('3');
  await expect(page.locator('#generate')).toBeEnabled();
  const before = plans;
  await page.getByLabel('各連結成分のマス数', {exact: true}).fill('1');
  await expect(page.locator('#status')).toContainText('は同じ制約です');
  expect(plans).toBe(before);
});

test('a special case is offered as a preset inside its general rule', async ({page}) => {
  await open(page, 4, 4);
  const general = page.locator('.rule-card[data-rule-id="color-component-size"]');
  const preset = general.locator('.rule-card[data-rule-id="black-dominoes"]');
  await expect(preset).toContainText('と同じ制約のプリセットです');
  await expect(page.locator('.rule-card[data-rule-id="run-length-limit"] .rule-card[data-rule-id="no-three-consecutive"]')).toBeVisible();
  await preset.getByLabel('黒マスを2個ずつにする', {exact: true}).check();
  const data = await generate(page);
  expect(data.status).toBe('ok');
  expect(data.record.rules.map(rule => rule.type)).toContain('black-dominoes');
  await page.locator('#mode-create').click();
  // Searching for the preset keeps its general rule on screen.
  await page.locator('#rule-search').fill('2個ずつ');
  await expect(general).toBeVisible(); await expect(preset).toBeVisible();
});
