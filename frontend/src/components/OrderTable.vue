<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId } from 'vue';
import { useOrdersStore } from '../stores/orders.js';
import { STATUS_ICONS, STATUS_LABELS } from '../orders/status.js';
import PriorityCell from './PriorityCell.vue';
import StatusButton from './StatusButton.vue';

const props = defineProps({
  orders: { type: Array, required: true },
  meta: { type: Object, required: true },
  statusFilter: { type: String, default: '' },
  loading: { type: Boolean, default: false },
});
const emit = defineEmits(['notify']);
const store = useOrdersStore();
const captionId = useId();

// The scroll region takes keyboard focus only while it actually overflows: a tab stop that
// scrolls nothing is noise. A ResizeObserver on the region and on the table catches both the
// window resizing and the content changing width.
const region = ref(null);
const regionScrolls = ref(false);
let resizeObserver = null;
const measureRegion = () => {
  const el = region.value;
  regionScrolls.value = Boolean(el) && el.scrollWidth > el.clientWidth;
};
onMounted(() => {
  if (typeof ResizeObserver === 'undefined') return;
  resizeObserver = new ResizeObserver(measureRegion);
  resizeObserver.observe(region.value);
  resizeObserver.observe(region.value.querySelector('table'));
});
onBeforeUnmount(() => resizeObserver?.disconnect());

const summary = computed(() => {
  const { page, limit, total } = props.meta;
  const scope = props.statusFilter ? `${STATUS_LABELS[props.statusFilter].toLowerCase()} orders` : 'orders';
  if (total === 0) return `No ${scope}`;
  // Only transient (the store steps back to the last page), but never print "Showing 21–20 of 20".
  if (props.orders.length === 0) return `No ${scope} on page ${page}`;
  const first = (page - 1) * limit + 1;
  const last = first + props.orders.length - 1;
  return `Showing ${first}–${last} of ${total} ${scope}`;
});

async function onSelect(order, target, trigger) {
  const orderEl = trigger.closest('[data-order]'); // keyed by order id, so it survives re-renders
  const listEl = trigger.closest('[data-order-list]'); // the layout (table or cards) the user is in
  const index = [...(listEl?.querySelectorAll('[data-order]') ?? [])].indexOf(orderEl);
  const { orderNo } = order;
  try {
    await store.updateStatus(order.id, target);
    emit('notify', { type: 'success', text: `Order ${orderNo} moved to ${STATUS_LABELS[target]}.` });
  } catch (err) {
    const reloaded = err.code === 'VERSION_CONFLICT' ? ' The list has been reloaded; check the order and try again.' : '';
    emit('notify', { type: 'error', text: `Order ${orderNo} was not updated: ${err.message}.${reloaded}` });
  }
  restoreFocus(orderEl, listEl, index);
}

// The clicked button disappears once the order's allowed transitions change (in the card layout
// its whole actions block does), which drops focus to <body>. Put it back on the same order:
// its first action, or its status if none are left. Completing an order reloads the page, which
// can drop the order from it (e.g. under the In progress filter); then take the order that moved
// into its place, or the empty-state message if none is left.
async function restoreFocus(orderEl, listEl, index) {
  await nextTick();
  const active = document.activeElement;
  if (active && active !== document.body && active.isConnected) return; // user already moved on
  if (!listEl?.isConnected) return;
  let el = orderEl?.isConnected ? orderEl : null;
  if (!el) {
    const rows = listEl.querySelectorAll('[data-order]');
    el = rows[Math.min(index, rows.length - 1)];
  }
  const target = el
    ? (el.querySelector('[data-order-actions] button') ?? el.querySelector('[data-status]'))
    : listEl.querySelector('[data-empty]');
  target?.focus();
}
</script>

<template>
  <div class="orders" :aria-busy="loading ? 'true' : 'false'">
    <!-- Desktop: data table, from 1024px. Below that the whole region is display:none, which also
         removes it from the a11y tree and the tab order. The region is a safety net: at 1024px and
         up the table fits, but an unbroken product name or 200% zoom scrolls inside it instead of
         widening the page. Focusable (only while it overflows) so keyboard users can scroll it;
         named by the caption. -->
    <div
      ref="region"
      class="table-scroll"
      role="region"
      :aria-labelledby="captionId"
      :tabindex="regionScrolls ? 0 : undefined"
      data-table-region
    >
      <table class="orders-table" data-order-list>
        <caption :id="captionId">
          <!-- The visible "Orders" heading sits right above; the name is for screen-reader table navigation. -->
          <span class="visually-hidden">Production orders: </span>
          <span class="caption-summary">{{ summary }}</span>
        </caption>
        <thead>
          <tr>
            <th scope="col">Order no.</th>
            <th scope="col">Product</th>
            <th scope="col" class="num">Quantity</th>
            <th scope="col">Due date</th>
            <th scope="col">Priority</th>
            <th scope="col">Status</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="order in orders" :key="order.id" data-order>
            <th scope="row" class="order-no">{{ order.orderNo }}</th>
            <td class="product">{{ order.productName }}</td>
            <td class="num">{{ order.quantity.toLocaleString() }}</td>
            <td><time :datetime="order.dueDate">{{ order.dueDate }}</time></td>
            <td><PriorityCell :order="order" /></td>
            <td>
              <span class="status" :class="`status--${order.status}`" tabindex="-1" data-status>
                <span class="status-icon" aria-hidden="true">{{ STATUS_ICONS[order.status] }}</span>
                {{ STATUS_LABELS[order.status] }}
                <span v-if="store.isPending(order.id)" class="status-saving">(saving…)</span>
              </span>
            </td>
            <td>
              <div class="actions" data-order-actions>
                <StatusButton
                  :order="order"
                  :pending="store.isPending(order.id)"
                  @select="(target, trigger) => onSelect(order, target, trigger)"
                />
                <span v-if="order.allowedTransitions.length === 0" class="muted">None</span>
              </div>
            </td>
          </tr>
          <tr v-if="orders.length === 0 && !loading">
            <td colspan="7" class="empty" tabindex="-1" data-empty>No orders to show.</td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Mobile: card list. -->
    <div class="orders-cards" data-order-list>
      <p class="cards-summary">{{ summary }}</p>
      <ul v-if="orders.length" class="card-list">
        <li v-for="order in orders" :key="order.id" class="card" data-order>
          <h3 class="card-title">{{ order.orderNo }}</h3>
          <dl class="card-fields">
            <div><dt>Product</dt><dd>{{ order.productName }}</dd></div>
            <div><dt>Quantity</dt><dd>{{ order.quantity.toLocaleString() }}</dd></div>
            <div>
              <dt>Due date</dt>
              <dd><time :datetime="order.dueDate">{{ order.dueDate }}</time></dd>
            </div>
            <div>
              <dt>Priority</dt>
              <dd><PriorityCell :order="order" /></dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>
                <span class="status" :class="`status--${order.status}`" tabindex="-1" data-status>
                  <span class="status-icon" aria-hidden="true">{{ STATUS_ICONS[order.status] }}</span>
                  {{ STATUS_LABELS[order.status] }}
                  <span v-if="store.isPending(order.id)" class="status-saving">(saving…)</span>
                </span>
              </dd>
            </div>
          </dl>
          <div v-if="order.allowedTransitions.length" class="actions" data-order-actions>
            <StatusButton
              :order="order"
              :pending="store.isPending(order.id)"
              @select="(target, trigger) => onSelect(order, target, trigger)"
            />
          </div>
        </li>
      </ul>
      <p v-else-if="!loading" class="empty" tabindex="-1" data-empty>No orders to show.</p>
    </div>
  </div>
</template>

<style scoped>
.table-scroll {
  overflow-x: auto;
  /* Makes the region the containing block of its absolutely positioned descendants (the
     .visually-hidden spans). Without it they escape the overflow clipping and widen the page. */
  position: relative;
}
.orders-table {
  width: 100%;
  border-collapse: collapse;
}
caption {
  text-align: left;
  padding-bottom: 0.5rem;
}
.caption-summary {
  font-size: 0.875rem;
  color: var(--color-muted);
}
th,
td {
  /* 0.625rem sides: the 7-column table must fit the 1024px viewport without scrolling. */
  padding: 0.625rem;
  text-align: left;
  vertical-align: middle;
  border-bottom: 1px solid var(--color-border);
}
thead th {
  font-size: 0.8125rem;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  color: var(--color-muted);
  border-bottom-width: 2px;
}
time {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.order-no {
  font-family: var(--font-mono);
  font-weight: 600;
  white-space: nowrap;
}
.product {
  /* An unbroken name (a pasted SKU list) wraps instead of pushing Actions off-screen. */
  overflow-wrap: anywhere;
}
.num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.empty {
  color: var(--color-muted);
  text-align: center;
  padding: 1.5rem;
}
.muted {
  color: var(--color-muted);
}

/* Status: icon + text carry the meaning; the color and border style only reinforce it. */
.status {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  padding: 0.125rem 0.625rem;
  border-radius: 999px;
  border: 1px solid currentColor;
  font-weight: 600;
  white-space: nowrap;
}
.status--PENDING {
  color: var(--color-pending);
  border-style: dashed;
}
.status--IN_PROGRESS {
  color: var(--color-progress);
}
.status--COMPLETED {
  color: var(--color-done);
  border-width: 2px;
}
.status-saving {
  font-weight: 400;
  color: var(--color-muted);
}

.orders-cards {
  display: none;
}
.card-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  /* Two columns once there is room for two 20rem cards (e.g. 1023px), one below that. */
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 20rem), 1fr));
  gap: 0.75rem;
}
.card {
  border: 1px solid var(--color-border);
  border-radius: 0.5rem;
  padding: 1rem;
  background: var(--color-surface);
}
.card-title {
  margin: 0 0 0.5rem;
  font-family: var(--font-mono);
  font-size: 1rem;
}
.card-fields {
  margin: 0 0 0.75rem;
  display: grid;
  gap: 0.375rem;
}
/* Direct children only: scoped styles also reach a child component's root element, so a bare
   descendant selector would turn PriorityCell's own <div> into this flex row too. */
.card-fields > div {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
}
.card-fields dt {
  color: var(--color-muted);
}
.card-fields dd {
  margin: 0;
  overflow-wrap: anywhere; /* an unbroken product name wraps instead of widening the card */
  text-align: right;
}
.cards-summary {
  margin: 0 0 0.75rem;
  color: var(--color-muted);
}

/* Cards below 1024px, table from 1024px. .98 rather than 1023: under browser zoom the viewport
   can be fractional (e.g. 1023.5px), and max-width: 1023px would leave it matching neither. */
@media (max-width: 1023.98px) {
  .table-scroll {
    display: none;
  }
  .orders-cards {
    display: block;
  }
}
</style>
