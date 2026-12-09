import {test, expect} from './manual-grids.js';

async function generate(page, size) {
  await page.goto('/');
  await page.locator('#family').selectOption('regions');
  await expect(page.locator('#rows')).toHaveValue('8');
  await page.locator('#rows').fill(String(size));
  await expect(page.locator('#cols')).toHaveValue(String(size)); // the board stays square
  await expect(page.locator('#generate')).toBeEnabled();
  const response = page.waitForResponse('**/api/generate');
  await page.locator('#generate').click();
  const result = await (await response).json();
  expect(result.status).toBe('ok');
  await expect(page.locator('#actions')).toBeVisible();
  return result;
}
const center = async locator => {const b = await locator.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2];};
const cell = (page, index) => page.locator(`#board .region-cell[data-cell-index="${index}"]`);

test('the generated layout is the only clue and is drawn as colored regions', async ({page}) => {
  const result = await generate(page, 6);
  expect(result.clues).toHaveLength(1);
  const rooms = result.clues[0].rooms;
  expect(new Set(rooms.flat()).size).toBe(6);
  await expect(page.locator('#board .region-cell')).toHaveCount(36);
  for (const [index, region] of rooms.flat().entries())
    await expect(cell(page, index)).toHaveAttribute('data-region', String(region));
  await expect(page.locator('#piece-status')).toHaveText('コマ 0 / 6');
  await expect(page.locator('#generated-rules-list li')).toHaveCount(3);
});

test('tap marks, drag marks several, double tap places a piece, each one undo step', async ({page}) => {
  await generate(page, 6);
  const first = cell(page, 0);
  await first.click(); await expect(first).toHaveAttribute('data-value', '0');
  // Two taps on one cell within 400 ms are a double tap; a later tap clears the mark.
  await page.waitForTimeout(450);
  await first.click(); await expect(first).toHaveAttribute('data-value', '-1');
  await page.waitForTimeout(450);
  await first.dblclick(); await expect(first).toHaveAttribute('data-value', '1');
  await expect(first.locator('.piece')).toBeVisible();
  await page.locator('#undo').click(); await expect(first).toHaveAttribute('data-value', '-1');
  await page.locator('#redo').click(); await expect(first).toHaveAttribute('data-value', '1');
  // A drag starting elsewhere marks cells but never overwrites the piece.
  await page.locator('#board').scrollIntoViewIfNeeded();
  await page.mouse.move(...await center(cell(page, 6))); await page.mouse.down();
  for (const index of [0, 1, 2]) await page.mouse.move(...await center(cell(page, index)), {steps: 3});
  await page.mouse.up();
  await expect(first).toHaveAttribute('data-value', '1');
  for (const index of [6, 1, 2]) await expect(cell(page, index)).toHaveAttribute('data-value', '0');
  await page.locator('#undo').click();
  for (const index of [6, 1, 2]) await expect(cell(page, index)).toHaveAttribute('data-value', '-1');
  // Two pieces in one row are flagged locally.
  await cell(page, 3).click({button: 'right'});
  await expect(cell(page, 3)).toHaveClass(/conflict/);
  await expect(page.locator('#piece-status')).toContainText('コマ 2 / 6');
  await page.waitForTimeout(450);
  await first.dblclick(); await expect(first).toHaveAttribute('data-value', '-1');
  await expect(cell(page, 3)).not.toHaveClass(/conflict/);
});

test('placing the pieces is checked on the server without marking every cell', async ({page}) => {
  const result = await generate(page, 5);
  const solution = result.record.solution.flat();
  for (const [index, value] of solution.entries()) if (value) await cell(page, index).click({button: 'right'});
  await expect(page.locator('#piece-status')).toContainText('すべて置きました');
  await page.locator('#check').click();
  await expect(page.locator('#answer-status')).toHaveText('正解です。すべてのルールとヒントを満たしています。');
  const piece = solution.indexOf(1);
  await cell(page, piece).click({button: 'right'});
  await cell(page, (piece + 2) % 25).click({button: 'right'});
  await page.locator('#check').click();
  await expect(page.locator('#answer-status')).toHaveText('まだ正解ではありません。ルールとヒントを確認してください。');
});

test('a shared placement puzzle restores the same regions', async ({page}) => {
  const result = await generate(page, 5);
  await page.locator('#share-puzzle').click();
  const url = await page.locator('#puzzle-url').inputValue();
  expect(url).toContain('#');
  await page.goto('about:blank');
  await page.goto(url);
  await expect(page.locator('#board .region-cell')).toHaveCount(25);
  for (const [index, region] of result.clues[0].rooms.flat().entries())
    await expect(cell(page, index)).toHaveAttribute('data-region', String(region));
});
