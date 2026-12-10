import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useOrdersStore } from '../src/stores/orders.js';
import { deferred, json, order, stubFetch } from './helpers.js';

let fetch;
beforeEach(() => {
  setActivePinia(createPinia());
  fetch = stubFetch();
});
afterEach(() => vi.unstubAllGlobals());

const loaded = async (orders = [order()]) => {
  const store = useOrdersStore();
  fetch.mockResolvedValueOnce(json(200, { data: orders, meta: { page: 1, limit: 20, total: orders.length } }));
  await store.fetchOrders();
  return store;
};

describe('fetchOrders', () => {
  it('sends page, limit and status, and stores data and meta', async () => {
    const store = useOrdersStore();
    fetch.mockResolvedValueOnce(json(200, { data: [order()], meta: { page: 2, limit: 20, total: 21 } }));
    await store.fetchOrders({ page: 2, status: 'PENDING' });
    expect(fetch.mock.calls[0][0]).toBe('/api/orders?page=2&limit=20&status=PENDING');
    expect(store.orders).toHaveLength(1);
    expect(store.meta.total).toBe(21);
    expect(store.statusFilter).toBe('PENDING');
  });

  it('discards a response that arrives after a newer request', async () => {
    const store = useOrdersStore();
    const slow = deferred();
    fetch.mockReturnValueOnce(slow.promise);
    fetch.mockResolvedValueOnce(json(200, { data: [order({ id: 2 })], meta: { page: 1, limit: 20, total: 1 } }));
    const first = store.fetchOrders();
    await store.fetchOrders({ status: 'COMPLETED' });
    slow.resolve(json(200, { data: [order({ id: 1 })], meta: { page: 1, limit: 20, total: 1 } }));
    await first;
    expect(store.orders.map((o) => o.id)).toEqual([2]);
  });
});

describe('createOrder', () => {
  it('posts the input and reloads the current page', async () => {
    const store = await loaded([]);
    fetch.mockResolvedValueOnce(json(201, order()));
    fetch.mockResolvedValueOnce(json(200, { data: [order()], meta: { page: 1, limit: 20, total: 1 } }));
    const created = await store.createOrder({ productName: 'Widget', quantity: 10, dueDate: '2026-12-20' });
    expect(created.orderNo).toBe('PO-20261210-0001');
    expect(fetch.mock.calls[1][1]).toMatchObject({ method: 'POST' });
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ productName: 'Widget', quantity: 10, dueDate: '2026-12-20' });
    expect(store.orders).toHaveLength(1);
  });

  it('rejects with the API error code and details', async () => {
    const store = await loaded([]);
    fetch.mockResolvedValueOnce(
      json(400, { error: { code: 'VALIDATION_ERROR', message: 'Invalid request', details: [{ path: 'dueDate', message: 'x' }] } }),
    );
    await expect(store.createOrder({})).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
  });
});

describe('updateStatus', () => {
  it('shows the target status before the server answers, then takes the server copy', async () => {
    const store = await loaded();
    const reply = deferred();
    fetch.mockReturnValueOnce(reply.promise);

    const pending = store.updateStatus(1, 'IN_PROGRESS');
    expect(store.orders[0].status).toBe('IN_PROGRESS');
    expect(store.isPending(1)).toBe(true);
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ status: 'IN_PROGRESS', version: 1 });

    reply.resolve(json(200, order({ status: 'IN_PROGRESS', version: 2, allowedTransitions: ['PENDING', 'COMPLETED'] })));
    await pending;
    expect(store.orders[0]).toMatchObject({ status: 'IN_PROGRESS', version: 2 });
    expect(store.isPending(1)).toBe(false);
  });

  it('rolls back and rethrows when the server rejects the change', async () => {
    const store = await loaded();
    fetch.mockResolvedValueOnce(
      json(409, { error: { code: 'INVALID_TRANSITION', message: 'Cannot change status', details: null } }),
    );
    await expect(store.updateStatus(1, 'IN_PROGRESS')).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
    expect(store.orders[0]).toMatchObject({ status: 'PENDING', version: 1 });
    expect(store.isPending(1)).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2); // no reload for a non-conflict error
  });

  it('rolls back on a network failure', async () => {
    const store = await loaded();
    fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(store.updateStatus(1, 'IN_PROGRESS')).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    expect(store.orders[0].status).toBe('PENDING');
  });

  it('reloads the list after a version conflict so a retry uses the fresh version', async () => {
    const store = await loaded();
    fetch.mockResolvedValueOnce(json(409, { error: { code: 'VERSION_CONFLICT', message: 'modified', details: {} } }));
    fetch.mockResolvedValueOnce(
      json(200, { data: [order({ status: 'IN_PROGRESS', version: 2 })], meta: { page: 1, limit: 20, total: 1 } }),
    );
    await expect(store.updateStatus(1, 'COMPLETED')).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    expect(store.orders[0]).toMatchObject({ status: 'IN_PROGRESS', version: 2 });
  });

  it('does not overwrite a reload that landed while the update was in flight', async () => {
    const store = await loaded();
    const reply = deferred();
    fetch.mockReturnValueOnce(reply.promise);
    const pending = store.updateStatus(1, 'IN_PROGRESS');

    fetch.mockResolvedValueOnce(
      json(200, { data: [order({ status: 'COMPLETED', version: 3 })], meta: { page: 1, limit: 20, total: 1 } }),
    );
    await store.fetchOrders();
    reply.resolve(json(500, { error: { code: 'INTERNAL_ERROR', message: 'boom' } }));
    await expect(pending).rejects.toThrow('boom');
    expect(store.orders[0].status).toBe('COMPLETED');
  });

  it('ignores a second request for an order that is already saving', async () => {
    const store = await loaded();
    const reply = deferred();
    fetch.mockReturnValueOnce(reply.promise);
    const first = store.updateStatus(1, 'IN_PROGRESS');
    await store.updateStatus(1, 'IN_PROGRESS');
    expect(fetch).toHaveBeenCalledTimes(2);
    reply.resolve(json(200, order({ status: 'IN_PROGRESS', version: 2 })));
    await first;
  });
});
