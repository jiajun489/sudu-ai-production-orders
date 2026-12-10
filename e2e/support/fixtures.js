import { test as base, expect } from '@playwright/test';
import { createDb } from '../../backend/src/db.js';
import { fixedDayClock } from '../../backend/src/lib/clock.js';
import { createOrderService } from '../../backend/src/orders/order.service.js';
import { DB_FILE, NOW, TODAY } from './env.js';

/**
 * Seeds through the real order service, not raw INSERTs, so order numbers, the per-day counter
 * and the status-event audit trail stay consistent with what the UI creates afterwards.
 * `createdOn` lets a fixture be created in the past: an order created on 2026-12-01 and due
 * 2026-12-08 is valid then, and overdue by TODAY (the API rejects past due dates at creation).
 */
function seeder(db) {
  return async function seed({ productName = 'Seeded widget', quantity = 10, dueDate, createdOn = TODAY, status = 'PENDING' }) {
    const service = createOrderService({ db, clock: fixedDayClock(createdOn) });
    let order = await service.create({ productName, quantity, dueDate });
    const path = { PENDING: [], IN_PROGRESS: ['IN_PROGRESS'], COMPLETED: ['IN_PROGRESS', 'COMPLETED'] }[status];
    for (const next of path) order = await service.updateStatus(order.id, { status: next, version: order.version });
    return order;
  };
}

/** Opens the dashboard in `page` with the browser clock pinned to the backend's instant. */
export async function openDashboard(page) {
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Production orders', level: 1 })).toBeVisible();
  await expect(page.locator('.orders')).toHaveAttribute('aria-busy', 'false');
}

export const test = base.extend({
  db: [
    async ({}, use) => {
      const db = createDb({ DB_CLIENT: 'sqlite', SQLITE_FILENAME: DB_FILE });
      await use(db);
      await db.destroy();
    },
    { scope: 'worker' },
  ],

  // Every test starts from an empty database: the delivery queue spans all open orders.
  cleanDatabase: [
    async ({ db }, use) => {
      await db('order_status_events').del();
      await db('production_orders').del();
      await db('order_no_counters').del();
      await use();
    },
    { auto: true },
  ],

  seed: async ({ db }, use) => use(seeder(db)),
});

export { expect };
