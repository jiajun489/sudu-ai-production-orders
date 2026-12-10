import { vi } from 'vitest';

export const order = (overrides = {}) => ({
  id: 1,
  orderNo: 'PO-20261210-0001',
  productName: 'Widget',
  quantity: 10,
  status: 'PENDING',
  dueDate: '2026-12-20',
  version: 1,
  createdAt: '2026-12-10T00:00:00.000Z',
  updatedAt: '2026-12-10T00:00:00.000Z',
  allowedTransitions: ['IN_PROGRESS'],
  priority: { score: 47, level: 'MEDIUM', reasons: ['Due in 10 days', 'Quantity 10 (low volume)'] },
  delivery: { projectedFinishDate: '2026-12-10', atRisk: false, daysLate: 0 },
  ...overrides,
});

export const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

/** A promise you resolve from the test, to observe state while a request is in flight. */
export function deferred() {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

export const stubFetch = () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  return fetch;
};
