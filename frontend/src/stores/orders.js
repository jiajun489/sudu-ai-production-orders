import { defineStore } from 'pinia';
import { ref } from 'vue';
import * as api from '../api/orders.js';

export const useOrdersStore = defineStore('orders', () => {
  const orders = ref([]);
  const meta = ref({ page: 1, limit: 20, total: 0 });
  const statusFilter = ref(''); // '' = all statuses
  const loading = ref(false);
  const loadError = ref(null);
  const pendingIds = ref(new Set());

  let latestRequest = 0;

  /** Loads one page. Responses that arrive after a newer request started are discarded. */
  async function fetchOrders({ page = meta.value.page, status = statusFilter.value } = {}) {
    const requestId = ++latestRequest;
    loading.value = true;
    loadError.value = null;
    try {
      let res = await api.listOrders({ page, limit: meta.value.limit, status });
      if (requestId !== latestRequest) return;
      // The page can disappear under us, e.g. completing the only order on the last page while a
      // status filter hides it. Without this the user is stranded on an empty page with no pager.
      const lastPage = Math.max(1, Math.ceil(res.meta.total / res.meta.limit));
      if (res.data.length === 0 && page > lastPage) {
        res = await api.listOrders({ page: lastPage, limit: meta.value.limit, status });
        if (requestId !== latestRequest) return;
      }
      orders.value = res.data;
      meta.value = res.meta;
      statusFilter.value = status;
    } catch (err) {
      if (requestId !== latestRequest) return;
      loadError.value = err;
      throw err;
    } finally {
      if (requestId === latestRequest) loading.value = false;
    }
  }

  /** Creates an order, then reloads the current page: the server owns sort order and pagination. */
  async function createOrder(input) {
    const order = await api.createOrder(input);
    await fetchOrders().catch(() => {}); // a failed reload surfaces through loadError; creation still succeeded
    return order;
  }

  const isPending = (id) => pendingIds.value.has(id);

  /**
   * Shows `target` immediately, then reconciles with the server. On failure the status is rolled
   * back and the error rethrown. A VERSION_CONFLICT also reloads the list; otherwise the stale
   * version would make every retry fail the same way.
   */
  async function updateStatus(id, target) {
    const order = orders.value.find((o) => o.id === id);
    if (!order) throw new Error(`Order ${id} is not loaded`);
    if (pendingIds.value.has(id)) return order;

    const previousStatus = order.status;
    pendingIds.value.add(id);
    order.status = target;
    try {
      const updated = await api.updateOrderStatus(id, { status: target, version: order.version });
      const index = orders.value.findIndex((o) => o.id === id);
      if (index !== -1) orders.value[index] = updated;
      // Completing an order removes it from the delivery queue, which moves up the projected finish
      // date of every order behind it. Start and Pause keep it in the queue, so they change nothing else.
      if (target === 'COMPLETED') await fetchOrders().catch(() => {}); // a failed reload surfaces through loadError
      return updated;
    } catch (err) {
      // If a reload replaced the list meanwhile, `order` is detached and this write is harmless.
      order.status = previousStatus;
      if (err.code === 'VERSION_CONFLICT') await fetchOrders().catch(() => {});
      throw err;
    } finally {
      pendingIds.value.delete(id);
    }
  }

  return { orders, meta, statusFilter, loading, loadError, isPending, fetchOrders, createOrder, updateStatus };
});
