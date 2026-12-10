import { expect } from '@playwright/test';

/** The order's row or card in whichever layout is visible (the other one is display:none). */
export const orderEl = (page, orderNo) => page.locator('[data-order]:visible').filter({ hasText: orderNo });

export const statusOf = (page, orderNo) => orderEl(page, orderNo).locator('[data-status]');

export const actionButton = (page, action, orderNo) =>
  orderEl(page, orderNo).getByRole('button', { name: `${action}, order ${orderNo}`, exact: true });

export const liveRegion = (page) => page.getByRole('status');

/** Waits until the order shows `label` and is no longer saving. */
export async function expectStatus(page, orderNo, label) {
  const status = statusOf(page, orderNo);
  await expect(status).toContainText(label);
  await expect(status).not.toContainText('saving');
}

export async function createOrderViaForm(page, { productName, quantity, dueDate }) {
  await page.getByLabel('Product name', { exact: true }).fill(productName);
  await page.getByLabel('Quantity', { exact: true }).fill(String(quantity));
  await page.getByLabel('Due date', { exact: true }).fill(dueDate);
  await page.getByRole('button', { name: 'Create order' }).click();
  // Read the number from the new order's own row: the live region may still hold the previous
  // create's message for a moment, so it can't tell which order this is. Product names are unique
  // per test.
  const row = page.locator('[data-order]:visible').filter({ hasText: productName });
  const orderNo = (await row.locator('.order-no, .card-title').textContent()).trim();
  await expect(liveRegion(page)).toContainText(`Order ${orderNo} created.`);
  return orderNo;
}

/** Presses Tab, keyboard only, until `target` has focus. Fails after `max` presses. */
export async function tabTo(page, target, max = 40) {
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error(`Tab never reached ${target}`);
}
