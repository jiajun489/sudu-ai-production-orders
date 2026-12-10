import { expect, openDashboard, test } from '../support/fixtures.js';
import { createOrderViaForm, orderEl } from '../support/ui.js';

test.describe('create order', () => {
  test('a submitted order appears with a PO number for the pinned business day', async ({ page }) => {
    await openDashboard(page);
    const orderNo = await createOrderViaForm(page, { productName: 'Gearbox housing', quantity: 120, dueDate: '2026-12-20' });

    expect(orderNo).toBe('PO-20261210-0001'); // TEST_TODAY reached the backend clock
    const row = orderEl(page, orderNo);
    await expect(row).toContainText('Gearbox housing');
    await expect(row).toContainText('120');
    await expect(row.locator('time').first()).toHaveText('2026-12-20');
    await expect(row.locator('[data-status]')).toContainText('Pending');
    await expect(page.getByLabel('Product name', { exact: true })).toBeFocused(); // ready for the next entry
  });

  test('an empty submit marks all three fields invalid and focuses the first; editing clears only that error', async ({ page }) => {
    await openDashboard(page);
    await page.getByRole('button', { name: 'Create order' }).click();

    const name = page.getByLabel('Product name', { exact: true });
    const quantity = page.getByLabel('Quantity', { exact: true });
    const due = page.getByLabel('Due date', { exact: true });
    for (const field of [name, quantity, due]) await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(name).toBeFocused();

    await quantity.fill('5');
    await expect(quantity).not.toHaveAttribute('aria-invalid');
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await expect(due).toHaveAttribute('aria-invalid', 'true');
  });
});
