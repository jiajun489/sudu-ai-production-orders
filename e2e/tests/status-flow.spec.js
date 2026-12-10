import { expect, openDashboard, test } from '../support/fixtures.js';
import { actionButton, expectStatus, orderEl } from '../support/ui.js';

test('Start → Pause → Start → Complete, with a confirmation that Cancel and Escape back out of', async ({ page, seed }) => {
  const { orderNo } = await seed({ dueDate: '2026-12-20' });
  await openDashboard(page);
  await expectStatus(page, orderNo, 'Pending');

  await actionButton(page, 'Start', orderNo).click();
  await expectStatus(page, orderNo, 'In progress');
  await actionButton(page, 'Pause', orderNo).click();
  await expectStatus(page, orderNo, 'Pending');
  await actionButton(page, 'Start', orderNo).click();
  await expectStatus(page, orderNo, 'In progress');

  const complete = actionButton(page, 'Complete', orderNo);
  const dialog = page.getByRole('dialog', { name: `Complete order ${orderNo}?` });

  // Cancel: nothing changes, focus returns to the trigger.
  await complete.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(complete).toBeFocused();
  await expectStatus(page, orderNo, 'In progress');

  // Escape: same.
  await complete.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(complete).toBeFocused();
  await expectStatus(page, orderNo, 'In progress');

  // Confirm: completed, and no actions are left.
  await complete.click();
  await dialog.getByRole('button', { name: 'Complete order' }).click();
  await expectStatus(page, orderNo, 'Completed');
  const row = orderEl(page, orderNo);
  await expect(row.locator('[data-order-actions]').getByRole('button')).toHaveCount(0);
  await expect(row.locator('[data-order-actions]')).toContainText('None');
});
