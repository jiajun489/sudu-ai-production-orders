import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InvalidTransitionError, ValidationError, VersionConflictError } from '../src/errors.js';
import { createOrderService } from '../src/orders/order.service.js';
import { DB_CLIENT, createTestDb, fixedClock, isPg, resetDb } from './helpers.js';

const input = { productName: 'Widget', quantity: 10, dueDate: '2026-12-20' };

describe(`order service [${DB_CLIENT}]`, () => {
  let db;
  let service;

  beforeAll(() => {
    db = createTestDb();
    service = createOrderService({ db, clock: fixedClock });
  });
  beforeEach(() => resetDb(db));
  afterAll(() => db.destroy());

  const eventsFor = (orderId) =>
    db('order_status_events').where({ order_id: orderId }).orderBy('id').select('from_status', 'to_status');

  describe('create', () => {
    it('creates a PENDING order with an order number, version 1 and a creation event', async () => {
      const order = await service.create(input);

      expect(order).toMatchObject({
        orderNo: 'PO-20261210-0001',
        status: 'PENDING',
        version: 1,
        dueDate: '2026-12-20',
        allowedTransitions: ['IN_PROGRESS'],
      });
      expect(await eventsFor(order.id)).toEqual([{ from_status: null, to_status: 'PENDING' }]);
    });

    it('rejects a past due date using the Asia/Kuala_Lumpur calendar day', async () => {
      // 17:30 UTC on Dec 9 is already 01:30 on Dec 10 in Kuala Lumpur.
      const lateEvening = createOrderService({ db, clock: { now: () => new Date('2026-12-09T17:30:00Z') } });

      await expect(lateEvening.create({ ...input, dueDate: '2026-12-09' })).rejects.toBeInstanceOf(ValidationError);
      await expect(lateEvening.create({ ...input, dueDate: '2026-12-10' })).resolves.toMatchObject({
        orderNo: 'PO-20261210-0001',
      });
    });

    it('gives concurrently created orders unique, gap-free order numbers', async () => {
      const n = 30;
      const orders = await Promise.all(Array.from({ length: n }, () => service.create(input)));

      const orderNos = orders.map((o) => o.orderNo).sort();
      expect(new Set(orderNos).size).toBe(n);
      expect(orderNos).toEqual(Array.from({ length: n }, (_, i) => `PO-20261210-${String(i + 1).padStart(4, '0')}`));
    });
  });

  describe('updateStatus', () => {
    it('applies a valid transition, bumps the version and records an event', async () => {
      const order = await service.create(input);
      const updated = await service.updateStatus(order.id, { status: 'IN_PROGRESS', version: 1 });

      expect(updated).toMatchObject({ status: 'IN_PROGRESS', version: 2, allowedTransitions: ['PENDING', 'COMPLETED'] });
      expect(await eventsFor(order.id)).toEqual([
        { from_status: null, to_status: 'PENDING' },
        { from_status: 'PENDING', to_status: 'IN_PROGRESS' },
      ]);
    });

    it('returns the current order for a same-status request without checking the version', async () => {
      const order = await service.create(input);

      await expect(service.updateStatus(order.id, { status: 'PENDING', version: 999 })).resolves.toMatchObject({
        status: 'PENDING',
        version: 1,
      });
      expect(await eventsFor(order.id)).toHaveLength(1);
    });

    it('rejects a stale version with VERSION_CONFLICT', async () => {
      const order = await service.create(input);
      await service.updateStatus(order.id, { status: 'IN_PROGRESS', version: 1 });

      const stale = service.updateStatus(order.id, { status: 'PENDING', version: 1 });
      await expect(stale).rejects.toBeInstanceOf(VersionConflictError);
      await expect(stale).rejects.toMatchObject({
        code: 'VERSION_CONFLICT',
        details: { currentVersion: 2, currentStatus: 'IN_PROGRESS' },
      });
    });

    it('rejects PENDING -> COMPLETED and any move out of COMPLETED with INVALID_TRANSITION', async () => {
      const order = await service.create(input);
      await expect(service.updateStatus(order.id, { status: 'COMPLETED', version: 1 })).rejects.toBeInstanceOf(
        InvalidTransitionError,
      );

      await service.updateStatus(order.id, { status: 'IN_PROGRESS', version: 1 });
      await service.updateStatus(order.id, { status: 'COMPLETED', version: 2 });
      await expect(service.updateStatus(order.id, { status: 'IN_PROGRESS', version: 3 })).rejects.toMatchObject({
        code: 'INVALID_TRANSITION',
        details: { allowedTransitions: [] },
      });
    });

    it('rejects an unknown order with NOT_FOUND', async () => {
      await expect(service.updateStatus(424242, { status: 'IN_PROGRESS', version: 1 })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });

    it('lets two identical concurrent requests both succeed with exactly one event', async () => {
      const order = await service.create(input);
      const results = await Promise.all(
        [1, 2].map(() => service.updateStatus(order.id, { status: 'IN_PROGRESS', version: 1 })),
      );

      expect(results.map((r) => [r.status, r.version])).toEqual([
        ['IN_PROGRESS', 2],
        ['IN_PROGRESS', 2],
      ]);
      expect(await eventsFor(order.id)).toHaveLength(2); // creation + one transition
    });

    // Deterministically exercises the 0-rows re-read path. pg only: it needs a second
    // connection to hold a row lock, and SQLite runs with a single connection.
    describe.runIf(isPg)('when it loses a race after its read', () => {
      // Proves the service already read v1 and is parked inside its conditional UPDATE, so the
      // outcome can only come from the 0-rows branch, not from the pre-update checks.
      async function untilBlockedOnRowLock() {
        for (let i = 0; i < 100; i++) {
          const { rows } = await db.raw(
            "select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()",
          );
          if (rows[0].n > 0) return;
          await sleep(20);
        }
        throw new Error('service never blocked on the row lock');
      }

      async function raceAgainst(order, competingChange, request) {
        const trx = await db.transaction();
        await trx('production_orders').where({ id: order.id }).update(competingChange);
        const pending = service.updateStatus(order.id, request);
        pending.catch(() => {}); // asserted by the caller; avoid an unhandled rejection while we wait
        await untilBlockedOnRowLock();
        await trx.commit();
        return pending;
      }

      it('returns 200 semantics when the competitor reached the same target', async () => {
        const order = await service.create(input);
        const result = await raceAgainst(
          order,
          { status: 'IN_PROGRESS', version: 2 },
          { status: 'IN_PROGRESS', version: 1 },
        );
        expect(result).toMatchObject({ status: 'IN_PROGRESS', version: 2 });
        expect(await eventsFor(order.id)).toHaveLength(1); // the competitor wrote no event; we must not add one
      });

      it('throws VERSION_CONFLICT when the competitor left a different state', async () => {
        const order = await service.create(input);
        await expect(
          raceAgainst(order, { version: 2 }, { status: 'IN_PROGRESS', version: 1 }),
        ).rejects.toMatchObject({ code: 'VERSION_CONFLICT', details: { currentVersion: 2, currentStatus: 'PENDING' } });
      });
    });
  });
});
