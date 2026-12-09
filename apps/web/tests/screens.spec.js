import {test, expect} from './manual-grids.js';

test('creating and playing use separate screens', async ({page}) => {
  await page.goto('/'); await expect(page.locator('#generate')).toBeEnabled();
  await expect(page.locator('#mode-create')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#recipe-form')).toBeVisible();
  await expect(page.locator('#to-play')).toBeHidden();

  // Without a puzzle the play screen only points back to creation.
  await page.locator('#mode-play').click();
  await expect(page.locator('#recipe-form')).toBeHidden();
  await expect(page.locator('#board')).toBeHidden();
  await expect(page.locator('#play-empty')).toBeVisible();
  await page.locator('#go-create').click();
  await expect(page.locator('#recipe-form')).toBeVisible();

  // A generated puzzle opens on the play screen without the settings.
  await page.locator('#generate').click();
  await expect(page.locator('#actions')).toBeVisible();
  await expect(page.locator('#mode-play')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#recipe-form')).toBeHidden();
  await expect(page.locator('#generated-rules')).toBeVisible();
  await expect(page.locator('#puzzle-url-fields')).toBeHidden();
  await page.locator('#share-puzzle').click();
  await expect(page.locator('#puzzle-url')).toBeVisible();
  const cell = page.locator('#board .cell:not(.fixed)').first();
  await cell.click(); await expect(cell).toHaveAttribute('data-value', '1');

  // Returning to creation keeps the puzzle and answer until a setting changes.
  await page.locator('#mode-create').click();
  await expect(page.locator('#actions')).toBeHidden();
  await page.locator('#go-play').click();
  await expect(cell).toHaveAttribute('data-value', '1');
  await page.locator('#mode-create').click();
  await page.locator('#seed').fill('1');
  await expect(page.locator('#to-play')).toBeHidden();
  await page.locator('#mode-play').click();
  await expect(page.locator('#play-empty')).toBeVisible();
});
