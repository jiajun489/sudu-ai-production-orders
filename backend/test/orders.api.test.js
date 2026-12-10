import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createRuleBasedScorer } from '../src/orders/scorer.js';
import { DB_CLIENT, createTestDb, fixedClock, resetDb } from './helpers.js';

const input = { productName: 'Widget', quantity: 10, dueDate: '2026-12-20' };

// Exact shape (toEqual fails on extra keys). The timestamp value is pinned by the fixed clock,
// so this proves both drivers serialise TIMESTAMPTZ / TEXT to the identical ISO-8601 UTC string.
const expectedOrder = {
  id: expect.any(Number),
  orderNo: 'PO-20261210-0001',
  productName: 'Widget',
  quantity: 10,
  status: 'PENDING',
  dueDate: '2026-12-20',
  version: 1,
  createdAt: '2026-12-10T02:00:00.000Z',
  updatedAt: '2026-12-10T02:00:00.000Z',
  allowedTransitions: ['IN_PROGRESS'],
  // Due in 10 days, 10 units: 60 − 20 + (20/3)·log10(10) = 46.7. One day of capacity finishes today.
  priority: { score: 47, level: 'MEDIUM', reasons: ['Due in 10 days', 'Quantity 10 (low volume)'] },
  delivery: { projectedFinishDate: '2026-12-10', atRisk: false, daysLate: 0 },
};

// The error envelope is an exact contract: toEqual fails on any extra or missing key.
const errorBody = (code, details) => ({ error: { code, message: expect.any(String), details } });
const validationError = (...paths) =>
  errorBody(
    'VALIDATION_ERROR',
    expect.arrayContaining(paths.map((path) => ({ path, message: expect.any(String) }))),
  );

async function expectJsonError(res, status, body) {
  expect(res.status).toBe(status);
  expect(res.headers['content-type']).toMatch(/^application\/json/);
  expect(res.body).toEqual(body);
}

describe(`orders API [${DB_CLIENT}]`, () => {
  let db;
  let api;

  beforeAll(() => {
    db = createTestDb();
    api = request(createApp({ db, clock: fixedClock }));
  });
  beforeEach(() => resetDb(db));
  afterAll(() => db.destroy());

  const createOrder = async (body = input) => (await api.post('/api/orders').send(body).expect(201)).body;

  it('returns the identical order shape from POST (201), GET (200) and PATCH (200)', async () => {
    const created = await api.post('/api/orders').send(input).expect(201);
    expect(created.body).toEqual(expectedOrder);

    const list = await api.get('/api/orders').expect(200);
    expect(list.body).toEqual({ data: [created.body], meta: { page: 1, limit: 20, total: 1 } });

    const patched = await api
      .patch(`/api/orders/${created.body.id}`)
      .send({ status: 'IN_PROGRESS', version: 1 })
      .expect(200);
    expect(patched.body).toEqual({
      ...created.body,
      status: 'IN_PROGRESS',
      version: 2,
      allowedTransitions: ['PENDING', 'COMPLETED'],
    });
  });

  it('does not advertise the framework (no X-Powered-By header)', async () => {
    const res = await api.get('/api/orders').expect(200);
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  describe('GET /api/orders', () => {
    it('200 with an empty page when there are no orders', async () => {
      const res = await api.get('/api/orders').expect(200);
      expect(res.body).toEqual({ data: [], meta: { page: 1, limit: 20, total: 0 } });
    });

    it('lists by due date then id, filtered by status, with a numeric total', async () => {
      const late = await createOrder({ ...input, dueDate: '2026-12-31' });
      const early = await createOrder({ ...input, dueDate: '2026-12-15' });
      await api.patch(`/api/orders/${early.id}`).send({ status: 'IN_PROGRESS', version: 1 }).expect(200);

      const all = await api.get('/api/orders').expect(200);
      expect(all.body.data.map((o) => o.id)).toEqual([early.id, late.id]);

      const pending = await api.get('/api/orders?status=PENDING&limit=1').expect(200);
      expect(pending.body.data.map((o) => o.id)).toEqual([late.id]);
      expect(pending.body.meta).toEqual({ page: 1, limit: 1, total: 1 });
    });

    it.each([
      ['status=DONE', 'status'],
      ['page=0', 'page'],
      ['page=abc', 'page'],
      ['limit=0', 'limit'],
      ['limit=101', 'limit'],
      ['limit=2.5', 'limit'],
      ['page=10001', 'page'], // MAX_PAGE
      ['sort=priority', ''], // unknown parameter: reported on the object itself
    ])('400 VALIDATION_ERROR for ?%s', async (query, path) => {
      await expectJsonError(await api.get(`/api/orders?${query}`), 400, validationError(path));
    });
  });

  describe('priority and delivery', () => {
    // 100 units/day keeps the queue arithmetic small. Today is 2026-12-10 (fixedClock).
    const withScorer = (options) =>
      request(createApp({ db, clock: fixedClock, scorer: createRuleBasedScorer(options) }));
    const smallPlant = () => withScorer({ dailyCapacity: 100 });

    const moveTo = async (order, ...statuses) => {
      let current = order;
      for (const status of statuses) {
        current = (await api.patch(`/api/orders/${current.id}`).send({ status, version: current.version }).expect(200)).body;
      }
      return current;
    };

    // Queue (due date, id): done(COMPLETED, excluded) → started(150) → onTime(100) → pushed(60).
    // Running totals 150 / 250 / 310 units = 2 / 3 / 4 production days, today counting as day 1.
    async function seedQueue() {
      const done = await moveTo(await createOrder({ ...input, quantity: 500, dueDate: '2026-12-10' }), 'IN_PROGRESS', 'COMPLETED');
      const started = await moveTo(await createOrder({ ...input, quantity: 150, dueDate: '2026-12-11' }), 'IN_PROGRESS');
      const onTime = await createOrder({ ...input, quantity: 100, dueDate: '2026-12-12' });
      const pushed = await createOrder({ ...input, quantity: 60, dueDate: '2026-12-12' });
      return { done, started, onTime, pushed };
    }

    // On its own, 60 units would finish today. The 250 units ahead of it push it a day late.
    const pushedPriority = {
      score: 68, // 60 − 4 + (20/3)·log10(60) = 67.9; MEDIUM already, so at-risk raises nothing
      level: 'MEDIUM',
      reasons: ['Due in 2 days', 'Quantity 60 (low volume)', 'Projected 1 day late'],
    };
    const pushedDelivery = { projectedFinishDate: '2026-12-13', atRisk: true, daysLate: 1 };

    it('projects each open order across the whole queue, not just the current page', async () => {
      const { done, started, onTime, pushed } = await seedQueue();

      const page1 = (await smallPlant().get('/api/orders?limit=2&page=1').expect(200)).body.data;
      expect(page1.map((o) => o.id)).toEqual([done.id, started.id]);
      expect(page1[0]).toMatchObject({ status: 'COMPLETED', priority: null, delivery: null });
      expect(page1[1].delivery).toEqual({ projectedFinishDate: '2026-12-11', atRisk: false, daysLate: 0 });

      const page2 = (await smallPlant().get('/api/orders?limit=2&page=2').expect(200)).body.data;
      expect(page2.map((o) => o.id)).toEqual([onTime.id, pushed.id]);
      expect(page2[0].delivery).toEqual({ projectedFinishDate: '2026-12-12', atRisk: false, daysLate: 0 });
      expect(page2[1]).toEqual({ ...pushed, priority: pushedPriority, delivery: pushedDelivery });
    });

    it('counts IN_PROGRESS orders in the queue even when the status filter hides them', async () => {
      const { pushed } = await seedQueue();
      const pending = (await smallPlant().get('/api/orders?status=PENDING').expect(200)).body.data;
      expect(pending.find((o) => o.id === pushed.id).delivery).toEqual(pushedDelivery);
    });

    it('changes with the daily capacity', async () => {
      const { pushed } = await seedQueue();
      const at1000 = (await api.get('/api/orders').expect(200)).body.data.find((o) => o.id === pushed.id);
      expect(at1000.delivery).toEqual({ projectedFinishDate: '2026-12-10', atRisk: false, daysLate: 0 });
      expect(at1000.priority.reasons).toEqual(['Due in 2 days', 'Quantity 60 (low volume)']);
    });

    it('returns null priority and delivery from PATCH to COMPLETED, and the queue behind it moves up', async () => {
      const { started, pushed } = await seedQueue();
      const res = await smallPlant()
        .patch(`/api/orders/${started.id}`)
        .send({ status: 'COMPLETED', version: started.version })
        .expect(200);
      expect(res.body).toMatchObject({ status: 'COMPLETED', priority: null, delivery: null });

      // 160 units: 2 production days, finishing on 2026-12-11, a day before it is due.
      const after = (await smallPlant().get('/api/orders').expect(200)).body.data.find((o) => o.id === pushed.id);
      expect(after.delivery).toEqual({ projectedFinishDate: '2026-12-11', atRisk: false, daysLate: 0 });
    });

    it('is computed on read: a later day gives a different answer without any write', async () => {
      const order = await createOrder({ ...input, dueDate: '2026-12-11' });
      const later = request(createApp({ db, clock: { now: () => new Date('2026-12-13T02:00:00.000Z') } }));
      const [read] = (await later.get('/api/orders').expect(200)).body.data;
      expect(read.priority).toEqual({ score: 67, level: 'HIGH', reasons: ['Overdue by 2 days: raised to HIGH', 'Quantity 10 (low volume)', 'Projected 2 days late'] });
      expect(read.delivery).toEqual({ projectedFinishDate: '2026-12-13', atRisk: true, daysLate: 2 });
      expect({ ...read, priority: order.priority, delivery: order.delivery }).toEqual(order);
    });
  });

  describe('POST /api/orders', () => {
    it.each([
      ['an unknown field', { ...input, priority: 1 }, ['']],
      ['zero quantity', { ...input, quantity: 0 }, ['quantity']],
      ['negative quantity', { ...input, quantity: -1 }, ['quantity']],
      ['fractional quantity', { ...input, quantity: 1.5 }, ['quantity']],
      ['quantity as a string', { ...input, quantity: '10' }, ['quantity']],
      ['an impossible due date', { ...input, dueDate: '2026-02-30' }, ['dueDate']],
      ['a badly formatted due date', { ...input, dueDate: '20/12/2026' }, ['dueDate']],
      ['a past due date', { ...input, dueDate: '2026-12-09' }, ['dueDate']],
      ['a due date more than 5 years ahead', { ...input, dueDate: '2031-12-11' }, ['dueDate']],
      ['a blank product name', { ...input, productName: '   ' }, ['productName']],
      ['a missing product name', { quantity: 10, dueDate: '2026-12-20' }, ['productName']],
      ['an empty body', {}, ['productName', 'quantity', 'dueDate']],
    ])('400 VALIDATION_ERROR for %s', async (_, body, paths) => {
      await expectJsonError(await api.post('/api/orders').send(body), 400, validationError(...paths));
    });

    it('accepts the last allowed page and due date', async () => {
      await api.get('/api/orders?page=10000').expect(200);
      await api.post('/api/orders').send({ ...input, dueDate: '2031-12-10' }).expect(201);
    });

    it('413 PAYLOAD_TOO_LARGE in the standard format for a body over 100 kB, not a 500', async () => {
      const res = await api.post('/api/orders').send({ ...input, productName: 'x'.repeat(150_000) });
      await expectJsonError(res, 413, errorBody('PAYLOAD_TOO_LARGE', null));
    });

    it.each(['text/plain', 'application/x-www-form-urlencoded'])('415 UNSUPPORTED_MEDIA_TYPE for a %s body', async (type) => {
      const res = await api.post('/api/orders').set('Content-Type', type).send('productName=Widget&quantity=1');
      await expectJsonError(res, 415, errorBody('UNSUPPORTED_MEDIA_TYPE', null));
    });

    it('400 with a clear message when there is no body at all', async () => {
      const res = await api.post('/api/orders');
      await expectJsonError(res, 400, errorBody('VALIDATION_ERROR', [{ path: '', message: 'Send a JSON object' }]));
      expect(res.body.error.message).toBe('Request body is required');
    });

    it('400 INVALID_JSON with null details for a malformed body', async () => {
      const res = await api.post('/api/orders').set('Content-Type', 'application/json').send('{"oops"');
      await expectJsonError(res, 400, errorBody('INVALID_JSON', null));
    });
  });

  describe('PATCH /api/orders/:id', () => {
    it.each([
      ['a non-numeric id', 'abc', { status: 'IN_PROGRESS', version: 1 }, ['id']],
      ['a zero id', '0', { status: 'IN_PROGRESS', version: 1 }, ['id']],
      ['an unknown status', ':id', { status: 'DONE', version: 1 }, ['status']],
      ['a missing version', ':id', { status: 'IN_PROGRESS' }, ['version']],
      ['a zero version', ':id', { status: 'IN_PROGRESS', version: 0 }, ['version']],
      ['version as a string', ':id', { status: 'IN_PROGRESS', version: '1' }, ['version']],
    ])('400 VALIDATION_ERROR for %s', async (_, idParam, body, paths) => {
      const { id } = await createOrder();
      const res = await api.patch(`/api/orders/${idParam === ':id' ? id : idParam}`).send(body);
      await expectJsonError(res, 400, validationError(...paths));
    });

    it('415 for a non-JSON body and 400 for a missing one, as on POST', async () => {
      const { id } = await createOrder();
      const wrongType = await api.patch(`/api/orders/${id}`).set('Content-Type', 'text/plain').send('IN_PROGRESS');
      await expectJsonError(wrongType, 415, errorBody('UNSUPPORTED_MEDIA_TYPE', null));
      const empty = await api.patch(`/api/orders/${id}`);
      await expectJsonError(empty, 400, errorBody('VALIDATION_ERROR', [{ path: '', message: 'Send a JSON object' }]));
    });

    it('404 NOT_FOUND with the id in details for an unknown order', async () => {
      const res = await api.patch('/api/orders/424242').send({ status: 'IN_PROGRESS', version: 1 });
      await expectJsonError(res, 404, errorBody('NOT_FOUND', { id: 424242 }));
    });

    it('409 INVALID_TRANSITION with from/to/allowedTransitions in details', async () => {
      const { id } = await createOrder();
      const res = await api.patch(`/api/orders/${id}`).send({ status: 'COMPLETED', version: 1 });
      await expectJsonError(
        res,
        409,
        errorBody('INVALID_TRANSITION', { from: 'PENDING', to: 'COMPLETED', allowedTransitions: ['IN_PROGRESS'] }),
      );
    });

    it('409 VERSION_CONFLICT with the current version and status in details', async () => {
      const { id } = await createOrder();
      await api.patch(`/api/orders/${id}`).send({ status: 'IN_PROGRESS', version: 1 }).expect(200);

      const res = await api.patch(`/api/orders/${id}`).send({ status: 'COMPLETED', version: 1 });
      await expectJsonError(
        res,
        409,
        errorBody('VERSION_CONFLICT', { currentVersion: 2, currentStatus: 'IN_PROGRESS' }),
      );
    });
  });
});
