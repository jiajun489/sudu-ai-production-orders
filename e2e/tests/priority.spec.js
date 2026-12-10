import { expect, openDashboard, test } from '../support/fixtures.js';
import { actionButton, createOrderViaForm, expectStatus, orderEl, tabTo } from '../support/ui.js';

test('a seeded overdue 10-unit order shows HIGH, and its reasons open with the keyboard', async ({ page, seed }) => {
  // Created on 12-01, due 12-08: valid then, two days overdue on TEST_TODAY (12-10).
  const { orderNo } = await seed({ quantity: 10, dueDate: '2026-12-08', createdOn: '2026-12-01' });
  await openDashboard(page);

  const row = orderEl(page, orderNo);
  const badge = row.locator('[data-priority]');
  await expect(badge).toContainText('High');
  await expect(badge).toContainText('67'); // the score is not changed by the override

  const toggle = row.getByRole('button', { name: `Reasons, order ${orderNo}` });
  const reasons = page.locator(`#${await toggle.getAttribute('aria-controls')}`);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(reasons).toBeHidden();

  await tabTo(page, toggle);
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(reasons).toBeVisible();
  await expect(reasons.getByRole('listitem')).toHaveText([
    'Overdue by 2 days: raised to HIGH',
    'Quantity 10 (low volume)',
    'Projected 2 days late',
  ]);

  await page.keyboard.press('Space');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(reasons).toBeHidden();
});

test('a later order pushed past its due date is at risk until the earlier one completes', async ({ page }) => {
  await openDashboard(page);
  // DAILY_CAPACITY=100, today is production day 1. Both are due 12-12 (production day 3).
  const first = await createOrderViaForm(page, { productName: 'First in queue', quantity: 300, dueDate: '2026-12-12' });
  const later = await createOrderViaForm(page, { productName: 'Pushed back', quantity: 150, dueDate: '2026-12-12' });

  // 300 units: 3 days, finishes 12-12, on time.
  await expect(orderEl(page, first).locator('[data-at-risk]')).toHaveCount(0);
  await expect(orderEl(page, first).locator('[data-finish]')).toContainText('2026-12-12');
  // 300 + 150 = 450 units: 5 days, finishes 12-14, two days late.
  const laterRow = orderEl(page, later);
  await expect(laterRow.locator('[data-at-risk]')).toContainText('At risk: 2 days late');
  await expect(laterRow.locator('[data-finish]')).toContainText('2026-12-14');

  await actionButton(page, 'Start', first).click();
  await expectStatus(page, first, 'In progress');
  await actionButton(page, 'Complete', first).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Complete order' }).click();
  await expectStatus(page, first, 'Completed');

  // Only its own 150 units are left ahead of it: 2 days, finishes 12-11, on time.
  await expect(laterRow.locator('[data-finish]')).toContainText('2026-12-11');
  await expect(laterRow.locator('[data-at-risk]')).toHaveCount(0);
});
