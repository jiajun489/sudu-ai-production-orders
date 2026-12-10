/** Mirrors the backend's `{ error: { code, message, details } }` envelope. status 0 = no response. */
export class ApiError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`/api/orders${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Could not reach the server. Check your connection and try again.');
  }
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    const e = payload?.error;
    throw new ApiError(res.status, e?.code ?? 'HTTP_ERROR', e?.message ?? `Request failed (HTTP ${res.status})`, e?.details ?? null);
  }
  return payload;
}

export function listOrders({ page, limit, status }) {
  const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (status) qs.set('status', status);
  return request(`?${qs}`);
}

export const createOrder = (input) => request('', { method: 'POST', body: input });

export const updateOrderStatus = (id, { status, version }) =>
  request(`/${id}`, { method: 'PATCH', body: { status, version } });
