<script setup>
import { nextTick, onMounted, ref } from 'vue';
import { storeToRefs } from 'pinia';
import { useOrdersStore } from '../stores/orders.js';
import { STATUSES, STATUS_LABELS } from '../orders/status.js';
import OrderForm from './OrderForm.vue';
import OrderTable from './OrderTable.vue';

const store = useOrdersStore();
const { orders, meta, statusFilter, loading, loadError } = storeToRefs(store);

const message = ref(null); // { type: 'success' | 'error', text }

/** Clears first so repeating the same text is still announced. */
async function notify(next) {
  message.value = null;
  await nextTick();
  message.value = next;
}

const totalPages = () => Math.max(1, Math.ceil(meta.value.total / meta.value.limit));

async function load(params) {
  try {
    await store.fetchOrders(params);
  } catch (err) {
    notify({ type: 'error', text: `Orders could not be loaded: ${err.message}` });
  }
}

const onFilterChange = (event) => load({ page: 1, status: event.target.value });
const goToPage = (page) => load({ page });

onMounted(() => load());
</script>

<template>
  <main class="dashboard">
    <h1>Production orders</h1>

    <!-- Present from first render and empty, so screen readers register it before any message. -->
    <div class="live-region" role="status" aria-live="polite" aria-atomic="true">
      <p v-if="message" class="message" :class="`message--${message.type}`">
        <span aria-hidden="true">{{ message.type === 'error' ? '✕' : '✓' }}</span>
        <span>
          <strong>{{ message.type === 'error' ? 'Error:' : 'Success:' }}</strong> {{ message.text }}
        </span>
      </p>
    </div>

    <section class="panel" aria-labelledby="new-order-heading">
      <h2 id="new-order-heading">New order</h2>
      <OrderForm @notify="notify" />
    </section>

    <section class="panel" aria-labelledby="orders-heading">
      <div class="list-header">
        <h2 id="orders-heading">Orders</h2>
        <div class="filter">
          <label for="status-filter">Status</label>
          <select id="status-filter" :value="statusFilter" @change="onFilterChange">
            <option value="">All statuses</option>
            <option v-for="s in STATUSES" :key="s" :value="s">{{ STATUS_LABELS[s] }}</option>
          </select>
        </div>
      </div>

      <div v-if="loadError" class="load-error">
        <p><strong>Orders could not be loaded.</strong> {{ loadError.message }}</p>
        <button type="button" class="secondary-button" @click="load()">Try again</button>
      </div>

      <OrderTable
        :orders="orders"
        :meta="meta"
        :status-filter="statusFilter"
        :loading="loading"
        @notify="notify"
      />

      <nav v-if="meta.total > meta.limit" class="pagination" aria-label="Order pages">
        <button type="button" class="secondary-button" :disabled="meta.page <= 1 || loading" @click="goToPage(meta.page - 1)">
          Previous<span class="visually-hidden"> page</span>
        </button>
        <span>Page {{ meta.page }} of {{ totalPages() }}</span>
        <button
          type="button"
          class="secondary-button"
          :disabled="meta.page >= totalPages() || loading"
          @click="goToPage(meta.page + 1)"
        >
          Next<span class="visually-hidden"> page</span>
        </button>
      </nav>
    </section>
  </main>
</template>

<style scoped>
.dashboard {
  max-width: 72rem;
  margin: 0 auto;
  padding: 1.5rem 1rem 3rem;
  display: grid;
  /* minmax(0, …): a grid track otherwise grows to its widest item's min-content, so one wide
     table would widen the whole page. The page now never exceeds the viewport. */
  grid-template-columns: minmax(0, 1fr);
  gap: 1.5rem;
}
h1 {
  margin: 0;
  font-size: 1.75rem;
}
h2 {
  margin: 0 0 1rem;
  font-size: 1.25rem;
}
.panel {
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: 0.5rem;
  padding: 1.25rem;
}
.list-header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: end;
  gap: 1rem;
  margin-bottom: 1rem;
}
.list-header h2 {
  margin: 0;
}
.filter {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.filter label {
  font-weight: 600;
}
select {
  min-height: 2.75rem;
  padding: 0.375rem 0.5rem;
  border: 1px solid var(--color-border-strong);
  border-radius: 0.375rem;
  font: inherit;
  background: var(--color-surface);
  color: inherit;
}
.message {
  margin: 0;
  display: flex;
  gap: 0.5rem;
  padding: 0.75rem 1rem;
  border-radius: 0.5rem;
  border: 1px solid;
  border-left-width: 6px;
}
.message--success {
  color: var(--color-done);
  background: var(--color-success-bg);
}
.message--error {
  color: var(--color-error);
  background: var(--color-error-bg);
}
.load-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
  margin-bottom: 1rem;
  color: var(--color-error);
}
.load-error p {
  margin: 0;
}
.pagination {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 1rem;
  margin-top: 1rem;
}
</style>
