import { expect, openDashboard, test } from '../support/fixtures.js';
import { actionButton, expectStatus, liveRegion, orderEl } from '../support/ui.js';

// A stale Start, or a stale Pause on an order that is already paused, is not a conflict: the API
// treats "already in the target state" as success (idempotent). A conflict needs the stale view
// to ask for a different state than the real one, so A completes the order while B, still
// showing it in progress, pauses it.
test('a stale change is refused, explained, and the stale list is reloaded', async ({ browser, seed }) => {
  const { orderNo } = await seed({ dueDate: '2026-12-20', status: 'IN_PROGRESS' });

  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  try {
    const a = await contextA.newPage();
    const b = await contextB.newPage();
    await openDashboard(a);
    await openDashboard(b);
    await expectStatus(b, orderNo, 'In progress');

    await actionButton(a, 'Complete', orderNo).click();
    await a.getByRole('dialog').getByRole('button', { name: 'Complete order' }).click();
    await expectStatus(a, orderNo, 'Completed');

    await actionButton(b, 'Pause', orderNo).click(); // B still thinks the order is in progress
    await expect(liveRegion(b)).toContainText(`Order ${orderNo} was not updated`);
    await expect(liveRegion(b)).toContainText('modified by someone else');
    await expect(liveRegion(b)).toContainText('The list has been reloaded');
    await expectStatus(b, orderNo, 'Completed');
    await expect(orderEl(b, orderNo).locator('[data-order-actions]').getByRole('button')).toHaveCount(0);
  } finally {
    await contextA.close();
    await contextB.close();
  }
});
