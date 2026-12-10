import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InvalidTransitionError, ValidationError, VersionConflictError } from '../src/errors.js';
import { createOrderService } from '../src/orders/order.service.js';
import { STATUSES } from '../src/orders/status.js';
import { DB_CLIENT, createTestDb, fixedClock, isPg, resetDb } from './helpers.js';

const input = { productName: 'Widget', quantity: 10, dueDate: '2026-12-20' };

const clockAt = (iso) => ({ now: () => new Date(iso) });

// Written out by hand on purpose: deriving it from TRANSITIONS would only test the table against itself.
//   ok      -> status changes, version + 1, one audit event appended
//   invalid -> InvalidTransitionError, nothing written
//   noop    -> same-status request: current order returned, nothing written, version not checked
const TRANSITION_TABLE = [
  ['PENDING', 'PENDING', 'noop'],
  ['PENDING', 'IN_PROGRESS', 'ok'],
  ['PENDING', 'COMPLETED', 'invalid'],
  ['IN_PROGRESS', 'PENDING', 'ok'],
  ['IN_PROGRESS', 'IN_PROGRESS', 'noop'],
  ['IN_PROGRESS', 'COMPLETED', 'ok'],
  ['COMPLETED', 'PENDING', 'invalid'],
  ['COMPLETED', 'IN_PROGRESS', 'invalid'],
  ['COMPLETED', 'COMPLETED', 'noop'],
];
const rowsWith = (outcome) => TRANSITION_TABLE.filter(([, , o]) => o === outcome);

// Shortest legal path from a fresh order to each status.
const PATH_TO = {
  PENDING: [],
  IN_PROGRESS: ['IN_PROGRESS'],
  COMPLETED: ['IN_PROGRESS', 'COMPLETED'],
};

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
  const orderCount = async () => Number((await db('production_orders').count({ n: '*' }))[0].n);
  const storedOrder = (id) => db('production_orders').where({ id }).first('status', 'version');

  async function orderIn(status) {
    let order = await service.create(input);
    for (const next of PATH_TO[status]) {
      order = await service.updateStatus(order.id, { status: next, version: order.version });
    }
    expect(order.status).toBe(status); // guards the fixture itself
    return order;
  }

  describe('create', () => {
    it('creates a PENDING order, version 1, numbered PO-<YYYYMMDD>-<NNNN>, with a creation event', async () => {
      const first = await service.create(input);
      const second = await service.create(input);

      expect(first).toMatchObject({
        status: 'PENDING',
        version: 1,
        quantity: 10,
        dueDate: '2026-12-20',
        allowedTransitions: ['IN_PROGRESS'],
      });
      expect(first.orderNo).toMatch(/^PO-\d{8}-\d{4}$/);
      expect([first.orderNo, second.orderNo]).toEqual(['PO-20261210-0001', 'PO-20261210-0002']);
      expect(await eventsFor(first.id)).toEqual([{ from_status: null, to_status: 'PENDING' }]);
    });

    it('restarts the sequence each Asia/Kuala_Lumpur calendar day, weekends included', async () => {
      await service.create(input); // Thu 2026-12-10, 10:00 in KL

      // 16:00 UTC Thu = 00:00 Fri in KL: the date flips at KL midnight, not UTC midnight.
      await expect(createOrderService({ db, clock: clockAt('2026-12-10T16:00:00Z') }).create(input)).resolves.toMatchObject(
        { orderNo: 'PO-20261211-0001' },
      );
      // Saturday gets its own sequence: the counter is per calendar day, not per working day.
      await expect(createOrderService({ db, clock: clockAt('2026-12-12T02:00:00Z') }).create(input)).resolves.toMatchObject(
        { orderNo: 'PO-20261212-0001' },
      );
    });

    it('gives concurrently created orders unique, gap-free order numbers', async () => {
      const n = 30;
      const orders = await Promise.all(Array.from({ length: n }, () => service.create(input)));

      const orderNos = orders.map((o) => o.orderNo).sort();
      expect(new Set(orderNos).size).toBe(n);
      expect(orderNos).toEqual(Array.from({ length: n }, (_, i) => `PO-20261210-${String(i + 1).padStart(4, '0')}`));
    });

    it('accepts the smallest valid quantity', async () => {
      await expect(service.create({ ...input, quantity: 1 })).resolves.toMatchObject({ quantity: 1 });
    });

    it.each([
      ['zero', 0],
      ['negative', -5],
      ['fractional', 1.5],
      ['numeric string', '10'],
      ['NaN', Number.NaN],
      ['missing', undefined],
    ])('rejects a %s quantity with ValidationError and writes nothing', async (_, quantity) => {
      const attempt = service.create({ ...input, quantity });

      await expect(attempt).rejects.toBeInstanceOf(ValidationError);
      await expect(attempt).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        details: [expect.objectContaining({ path: 'quantity' })],
      });
      expect(await orderCount()).toBe(0);
    });

    it('rejects a past due date using the Asia/Kuala_Lumpur calendar day, and writes nothing', async () => {
      // 17:30 UTC on Dec 9 is already 01:30 on Dec 10 in Kuala Lumpur.
      const lateEvening = createOrderService({ db, clock: clockAt('2026-12-09T17:30:00Z') });

      const attempt = lateEvening.create({ ...input, dueDate: '2026-12-09' });
      await expect(attempt).rejects.toBeInstanceOf(ValidationError);
      await expect(attempt).rejects.toMatchObject({ details: [expect.objectContaining({ path: 'dueDate' })] });
      expect(await orderCount()).toBe(0);

      await expect(lateEvening.create({ ...input, dueDate: '2026-12-10' })).resolves.toMatchObject({
        orderNo: 'PO-20261210-0001',
      });
    });

    it('accepts a due date exactly 5 years ahead (Asia/Kuala_Lumpur), and rejects one day more', async () => {
      // 17:30 UTC on Dec 9 is Dec 10 in Kuala Lumpur, so the limit is 2031-12-10, not 2031-12-09.
      const lateEvening = createOrderService({ db, clock: clockAt('2026-12-09T17:30:00Z') });

      const attempt = lateEvening.create({ ...input, dueDate: '2031-12-11' });
      await expect(attempt).rejects.toBeInstanceOf(ValidationError);
      await expect(attempt).rejects.toMatchObject({
        details: [{ path: 'dueDate', message: 'Must be on or before 2031-12-10 (Asia/Kuala_Lumpur)' }],
      });
      expect(await orderCount()).toBe(0);

      await expect(lateEvening.create({ ...input, dueDate: '2031-12-10' })).resolves.toMatchObject({ dueDate: '2031-12-10' });
    });

    it('does not burn order numbers on rejected input', async () => {
      await expect(service.create({ ...input, quantity: 0 })).rejects.toThrow();
      await expect(service.create({ ...input, dueDate: '2000-01-01' })).rejects.toThrow();

      await expect(service.create(input)).resolves.toMatchObject({ orderNo: 'PO-20261210-0001' });
    });
  });

  describe('updateStatus transitions', () => {
    it('the table covers every (from, to) pair exactly once', () => {
      const pairs = TRANSITION_TABLE.map(([from, to]) => `${from}->${to}`);
      const all = STATUSES.flatMap((from) => STATUSES.map((to) => `${from}->${to}`));
      expect([...pairs].sort()).toEqual([...all].sort());
    });

    it.each(rowsWith('ok'))('%s -> %s is allowed: version + 1 and one audit event', async (from, to) => {
      const order = await orderIn(from);
      const eventsBefore = await eventsFor(order.id);

      const updated = await service.updateStatus(order.id, { status: to, version: order.version });

      expect(updated).toMatchObject({ status: to, version: order.version + 1 });
      expect(await eventsFor(order.id)).toEqual([...eventsBefore, { from_status: from, to_status: to }]);
    });

    it.each(rowsWith('invalid'))('%s -> %s is rejected with INVALID_TRANSITION', async (from, to) => {
      const order = await orderIn(from);
      const eventsBefore = await eventsFor(order.id);

      const attempt = service.updateStatus(order.id, { status: to, version: order.version });

      await expect(attempt).rejects.toBeInstanceOf(InvalidTransitionError);
      await expect(attempt).rejects.toMatchObject({ code: 'INVALID_TRANSITION', details: { from, to } });
      expect(await storedOrder(order.id)).toEqual({ status: from, version: order.version });
      expect(await eventsFor(order.id)).toEqual(eventsBefore);
    });

    it.each(rowsWith('noop'))('%s -> %s returns the current order without checking the version', async (from, to) => {
      const order = await orderIn(from);
      const eventsBefore = await eventsFor(order.id);

      await expect(service.updateStatus(order.id, { status: to, version: 999 })).resolves.toMatchObject({
        status: from,
        version: order.version,
      });
      expect(await eventsFor(order.id)).toEqual(eventsBefore);
    });

    it('rejects an unknown order with NOT_FOUND', async () => {
      await expect(service.updateStatus(424242, { status: 'IN_PROGRESS', version: 1 })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });
  });

  describe('updateStatus optimistic locking', () => {
    it.each([
      ['behind', -1],
      ['ahead of', +1],
    ])('a version %s the stored one throws VersionConflictError and writes nothing', async (_, offset) => {
      const order = await orderIn('IN_PROGRESS'); // version 2
      const eventsBefore = await eventsFor(order.id);

      const attempt = service.updateStatus(order.id, { status: 'COMPLETED', version: order.version + offset });

      await expect(attempt).rejects.toBeInstanceOf(VersionConflictError);
      await expect(attempt).rejects.toMatchObject({
        code: 'VERSION_CONFLICT',
        details: { currentVersion: 2, currentStatus: 'IN_PROGRESS' },
      });
      expect(await storedOrder(order.id)).toEqual({ status: 'IN_PROGRESS', version: 2 });
      expect(await eventsFor(order.id)).toEqual(eventsBefore);
    });

    it('checks the version before the transition rule', async () => {
      // Stale AND illegal: the client must be told to reload first, not that the move is illegal.
      const order = await orderIn('COMPLETED'); // version 3
      await expect(service.updateStatus(order.id, { status: 'PENDING', version: 1 })).rejects.toBeInstanceOf(
        VersionConflictError,
      );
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
