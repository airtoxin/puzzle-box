import {test, expect} from '@playwright/test';

for (const width of [320, 390, 430]) test(`10x10 fits and taps without scrolling at ${width}`, async ({browser}) => {
  const context = await browser.newContext({viewport:{width,height:844}, hasTouch:true});
  const page = await context.newPage();
  await page.goto('/'); await expect(page.locator('#generate')).toBeEnabled();
  await page.locator('#rows').fill('10'); await page.locator('#cols').fill('10');
  await page.getByLabel('白マスをつなぐ', {exact:true}).uncheck();
  await page.getByLabel('黒マス数', {exact:true}).fill('0');
  await page.locator('#generate').click(); await expect(page.locator('#actions')).toBeVisible();
  const board = page.locator('#board');
  await expect.poll(() => board.evaluate(el => el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  for (const index of [0,9,90,99]) {
    const cell = page.locator(`[data-cell-index="${index}"]`);
    await cell.tap(); await expect(cell).toHaveAttribute('data-value','0');
  }
  await page.locator('#undo').click(); await expect(page.locator('[data-cell-index="99"]')).toHaveAttribute('data-value','-1');
  await page.locator('#redo').click(); await expect(page.locator('[data-cell-index="99"]')).toHaveAttribute('data-value','0');
  await page.locator('#board-size').click();
  await expect.poll(() => board.evaluate(el => el.scrollWidth-el.clientWidth)).toBeGreaterThan(0);
  await page.locator('#board-size').click();
  await expect.poll(() => board.evaluate(el => el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await page.locator('#share-puzzle').click(); const url = await page.locator('#puzzle-url').inputValue();
  await page.goto(url); await page.reload(); await expect(page.locator('#actions')).toBeVisible();
  await expect(page.locator('#recipe-editor')).not.toHaveAttribute('open','');
  await expect(page.locator('#generated-rules')).toBeVisible();
  await expect.poll(async () => (await board.boundingBox()).y).toBeGreaterThanOrEqual(0);
  expect((await board.boundingBox()).y).toBeLessThan(300);
  await expect.poll(() => board.evaluate(el => el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:test.info().outputPath(`shared-${width}.png`)});
  await page.locator('#recipe-editor > summary').click();
  await expect(page.locator('#generate')).toBeVisible();
  await page.locator('#cols').fill('8'); await expect(page.locator('#board .cell')).toHaveCount(80);
  await context.close();
});


test('single orthogonal clues stay legible in a fitted mobile board', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/'); await expect(page.locator('#generate')).toBeEnabled();
  await page.locator('#rows').fill('10'); await page.locator('#cols').fill('10');
  await page.getByLabel('色を固定せず上下左右の黒数を指定',{exact:true}).check();
  await page.getByLabel('上下左右の黒数（. は数字なし、0も有効）',{exact:true})
    .fill(Array.from({length:10},()=>Array(10).fill('0').join(' ')).join('\n'));
  await expect(page.locator('#board .orthogonal-number')).toHaveCount(100);
  await expect.poll(() => page.locator('#board').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  const number = page.locator('#board .orthogonal-number').first();
  expect((await number.boundingBox()).height).toBeGreaterThan(10);
  await page.setViewportSize({width:844,height:390});
  await expect.poll(() => page.locator('#board').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
});
