import {test, expect} from './manual-grids.js';

async function generate(page, family, rows, cols) {
  await page.goto('/');
  if (family) await page.locator('#family').selectOption(family);
  if (rows) {await page.locator('#rows').fill(String(rows)); await page.locator('#cols').fill(String(cols));}
  await expect(page.locator('#generate')).toBeEnabled();
  const response = page.waitForResponse('**/api/generate');
  await page.locator('#generate').click();
  expect((await (await response).json()).status).toBe('ok');
  await expect(page.locator('#actions')).toBeVisible();
}
const center = async locator => {const b = await locator.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2];};

test('dragging paints every cell passed over as one undoable stroke', async ({page}) => {
  await generate(page, undefined, 4, 4);
  const row = await page.locator('#board .cell:enabled').all();
  const cells = [];
  for (const cell of row) if (Number(await cell.getAttribute('data-cell-index')) < 8) cells.push(cell);
  const [first, last] = [cells[0], cells.at(-1)];
  await page.mouse.move(...await center(first)); await page.mouse.down();
  for (const cell of cells.slice(1)) await page.mouse.move(...await center(cell), {steps: 3});
  await page.mouse.up();
  for (const cell of cells) await expect(cell).toHaveAttribute('data-value', '1');
  await page.locator('#undo').click();
  for (const cell of cells) await expect(cell).toHaveAttribute('data-value', '-1');
  await page.locator('#redo').click();
  await expect(first).toHaveAttribute('data-value', '1'); await expect(last).toHaveAttribute('data-value', '1');
  // A plain click after the stroke still changes exactly one cell, once.
  await first.click(); await expect(first).toHaveAttribute('data-value', '0');
  await expect(last).toHaveAttribute('data-value', '1');
});

test('right click walks the cycle backwards and arrow keys move between cells', async ({page}) => {
  await generate(page, undefined, 3, 3);
  const cell = page.locator('#board .cell:enabled').first();
  await cell.click({button: 'right'}); await expect(cell).toHaveAttribute('data-value', '0');
  await cell.click({button: 'right'}); await expect(cell).toHaveAttribute('data-value', '1');
  await cell.click(); await expect(cell).toHaveAttribute('data-value', '0');
  const index = Number(await cell.getAttribute('data-cell-index'));
  await cell.focus(); await page.keyboard.press('ArrowRight');
  const focused = page.locator('#board .cell:focus');
  expect(Number(await focused.getAttribute('data-cell-index'))).toBeGreaterThan(index);
  await page.keyboard.press('Space'); await expect(focused).toHaveAttribute('data-value', '1');
});

test('dragging along edges draws a line in one stroke', async ({page}) => {
  await generate(page, 'slitherlink', 2, 2);
  const edges = page.locator('#board .edge.horizontal:enabled');
  const top = [];
  for (const edge of await edges.all()) if ((await edge.getAttribute('aria-label')).includes('横辺 1行')) top.push(edge);
  test.skip(top.length < 2, 'the generated clues fixed a top edge');
  await page.mouse.move(...await center(top[0])); await page.mouse.down();
  await page.mouse.move(...await center(top[1]), {steps: 5}); await page.mouse.up();
  for (const edge of top) await expect(edge).toHaveAttribute('data-value', '1');
  await page.locator('#undo').click();
  for (const edge of top) await expect(edge).toHaveAttribute('data-value', '-1');
});
