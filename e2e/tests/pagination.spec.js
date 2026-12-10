import { expect, openDashboard, test } from '../support/fixtures.js';
import { actionButton, orderEl } from '../support/ui.js';

test('completing the only order on the last page steps back to the last page that exists', async ({ page, seed }) => {
  // 21 in-progress orders: 20 on page 1, and the last one alone on page 2.
  for (let i = 1; i <= 20; i += 1) {
    await seed({ productName: `Frame ${String(i).padStart(2, '0')}`, dueDate: '2026-12-20', status: 'IN_PROGRESS' });
  }
  const last = await seed({ productName: 'Last one', dueDate: '2026-12-31', status: 'IN_PROGRESS' });

  await openDashboard(page);
  await page.getByLabel('Status', { exact: true }).selectOption('IN_PROGRESS');
  const caption = page.locator('.caption-summary');
  await expect(caption).toHaveText('Showing 1–20 of 21 in progress orders');

  const pager = page.getByRole('navigation', { name: 'Order pages' });
  await pager.getByRole('button', { name: 'Next page' }).click();
  await expect(caption).toHaveText('Showing 21–21 of 21 in progress orders');

  await actionButton(page, 'Complete', last.orderNo).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Complete order' }).click();

  // Not stranded on an empty page 2 without a pager: back on page 1, which is now the only one.
  await expect(caption).toHaveText('Showing 1–20 of 20 in progress orders');
  await expect(page.locator('[data-order]:visible')).toHaveCount(20);
  await expect(orderEl(page, last.orderNo)).toHaveCount(0);
  await expect(pager).toBeHidden();
  await expect(page.getByRole('status')).toContainText(`Order ${last.orderNo} moved to Completed.`);
  // Focus lands on an action of the order that now sits where the completed one was, not on <body>.
  await expect(page.locator('[data-order]:visible').first().locator('[data-order-actions] button').first()).toBeFocused();
});
