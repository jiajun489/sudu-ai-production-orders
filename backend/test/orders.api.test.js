import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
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
};

const errorBody = (code) => ({
  error: { code, message: expect.any(String), details: expect.anything() },
});

describe(`orders API [${DB_CLIENT}]`, () => {
  let db;
  let api;

  beforeAll(() => {
    db = createTestDb();
    api = request(createApp({ db, clock: fixedClock }));
  });
  beforeEach(() => resetDb(db));
  afterAll(() => db.destroy());

  it('returns the identical order shape from POST, GET and PATCH', async () => {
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

  it('lists by due date then id, filtered by status, with a numeric total', async () => {
    const late = (await api.post('/api/orders').send({ ...input, dueDate: '2026-12-31' })).body;
    const early = (await api.post('/api/orders').send({ ...input, dueDate: '2026-12-15' })).body;
    await api.patch(`/api/orders/${early.id}`).send({ status: 'IN_PROGRESS', version: 1 });

    const all = await api.get('/api/orders').expect(200);
    expect(all.body.data.map((o) => o.id)).toEqual([early.id, late.id]);

    const pending = await api.get('/api/orders?status=PENDING&limit=1').expect(200);
    expect(pending.body.data.map((o) => o.id)).toEqual([late.id]);
    expect(pending.body.meta).toEqual({ page: 1, limit: 1, total: 1 });
  });

  it.each([
    ['unknown field', { ...input, priority: 1 }],
    ['zero quantity', { ...input, quantity: 0 }],
    ['fractional quantity', { ...input, quantity: 1.5 }],
    ['quantity as string', { ...input, quantity: '10' }],
    ['impossible date', { ...input, dueDate: '2026-02-30' }],
    ['past date', { ...input, dueDate: '2026-12-09' }],
    ['missing product name', { quantity: 10, dueDate: '2026-12-20' }],
  ])('rejects %s with 400 VALIDATION_ERROR', async (_, body) => {
    const res = await api.post('/api/orders').send(body).expect(400);
    expect(res.body).toEqual(errorBody('VALIDATION_ERROR'));
  });

  it('rejects malformed JSON with 400 INVALID_JSON', async () => {
    const res = await api.post('/api/orders').set('Content-Type', 'application/json').send('{"oops"').expect(400);
    expect(res.body).toEqual({ error: { code: 'INVALID_JSON', message: expect.any(String), details: null } });
  });

  it('rejects limit above 100 and unknown query params with 400', async () => {
    await api.get('/api/orders?limit=101').expect(400);
    await api.get('/api/orders?sort=priority').expect(400);
  });

  it('maps domain errors to 404 and 409', async () => {
    const res404 = await api.patch('/api/orders/424242').send({ status: 'IN_PROGRESS', version: 1 }).expect(404);
    expect(res404.body).toEqual(errorBody('NOT_FOUND'));

    const { id } = (await api.post('/api/orders').send(input)).body;
    const invalid = await api.patch(`/api/orders/${id}`).send({ status: 'COMPLETED', version: 1 }).expect(409);
    expect(invalid.body).toEqual(errorBody('INVALID_TRANSITION'));

    await api.patch(`/api/orders/${id}`).send({ status: 'IN_PROGRESS', version: 1 }).expect(200);
    const stale = await api.patch(`/api/orders/${id}`).send({ status: 'PENDING', version: 1 }).expect(409);
    expect(stale.body).toEqual({
      error: {
        code: 'VERSION_CONFLICT',
        message: expect.any(String),
        details: { currentVersion: 2, currentStatus: 'IN_PROGRESS' },
      },
    });
  });
});
