// Specs written for hand-typed grids import `test` from here.  The page
// normally starts with every number grid and room map set to "おまかせ";
// these specs check typed grids, so they start with the toggles off.
// auto-grids.spec.js covers the default.
import {test as base, expect} from '@playwright/test';

export const test = base.extend({
  page: async ({page}, use) => {
    await page.addInitScript(() => {globalThis.puzzleBoxManualGrids = true;});
    await use(page);
  },
});
export {expect};
