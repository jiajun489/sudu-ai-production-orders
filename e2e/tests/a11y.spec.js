import AxeBuilder from '@axe-core/playwright';
import { expect, openDashboard, test } from '../support/fixtures.js';
import { actionButton, orderEl } from '../support/ui.js';

const BLOCKING = ['serious', 'critical'];

/** Runs axe, attaches every finding to the report, and fails on serious or critical ones. */
async function expectNoBlockingViolations(page, testInfo, name) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const summary = violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    targets: v.nodes.map((n) => n.target.join(' ')),
  }));
  await testInfo.attach(`axe-${name}`, { body: JSON.stringify(summary, null, 2), contentType: 'application/json' });
  expect(summary.filter((v) => BLOCKING.includes(v.impact)), `axe (${name})`).toEqual([]);
}

test.describe('accessibility (axe)', () => {
  let orders;
  test.beforeEach(async ({ page, seed }) => {
    orders = {
      onTime: await seed({ productName: 'Pallet frame', quantity: 40, dueDate: '2026-12-20' }),
      atRisk: await seed({ productName: 'Steel bracket', quantity: 250, dueDate: '2026-12-11', status: 'IN_PROGRESS' }),
      overdue: await seed({ productName: 'Fasteners', quantity: 10, dueDate: '2026-12-08', createdOn: '2026-12-01' }),
      done: await seed({ productName: 'Casing', quantity: 5_000, dueDate: '2026-12-15', status: 'COMPLETED' }),
    };
    await openDashboard(page);
  });

  test('main page', async ({ page }, testInfo) => {
    await expectNoBlockingViolations(page, testInfo, 'main');
  });

  test('with reasons expanded', async ({ page }, testInfo) => {
    for (const { orderNo } of [orders.onTime, orders.atRisk, orders.overdue]) {
      const toggle = orderEl(page, orderNo).getByRole('button', { name: `Reasons, order ${orderNo}` });
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    }
    await expectNoBlockingViolations(page, testInfo, 'reasons-expanded');
  });

  test('with the confirmation dialog open', async ({ page }, testInfo) => {
    await actionButton(page, 'Complete', orders.atRisk.orderNo).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectNoBlockingViolations(page, testInfo, 'dialog-open');
  });
});
