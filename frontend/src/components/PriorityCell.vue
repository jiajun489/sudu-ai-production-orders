<script setup>
import { ref, useId } from 'vue';
import { PRIORITY_ICONS, PRIORITY_LABELS, plural } from '../orders/priority.js';

defineProps({
  order: { type: Object, required: true },
});

const expanded = ref(false);
const reasonsId = useId();
</script>

<template>
  <div v-if="order.priority" class="priority">
    <!-- Level text + shape carry the meaning; color and border only reinforce it. -->
    <span class="priority-badge" :class="`priority--${order.priority.level}`" data-priority>
      <span class="priority-icon" aria-hidden="true">{{ PRIORITY_ICONS[order.priority.level] }}</span>
      {{ PRIORITY_LABELS[order.priority.level] }}
      <span class="priority-score">
        <span aria-hidden="true">·</span><span class="visually-hidden">, score</span> {{ order.priority.score }}
      </span>
    </span>

    <p v-if="order.delivery?.atRisk" class="at-risk" data-at-risk>
      <span aria-hidden="true">⚠</span>
      <span><strong>At risk:</strong> {{ plural(order.delivery.daysLate, 'day') }} late</span>
    </p>
    <p v-if="order.delivery" class="finish" data-finish>
      Projected finish
      <time :datetime="order.delivery.projectedFinishDate">{{ order.delivery.projectedFinishDate }}</time>
    </p>

    <!-- Disclosure: a real button (Enter/Space for free), aria-expanded for state, and the list
         stays in the DOM (hidden) so aria-controls always points at an existing element. -->
    <button
      type="button"
      class="reasons-toggle"
      :aria-expanded="expanded ? 'true' : 'false'"
      :aria-controls="reasonsId"
      :aria-label="`Reasons, order ${order.orderNo}`"
      @click="expanded = !expanded"
    >
      <span class="reasons-chevron" aria-hidden="true">{{ expanded ? '▾' : '▸' }}</span> Reasons
    </button>
    <ul :id="reasonsId" class="reasons" :hidden="!expanded">
      <li v-for="reason in order.priority.reasons" :key="reason">{{ reason }}</li>
    </ul>
  </div>
  <span v-else class="muted" data-priority-none>
    <span aria-hidden="true">—</span><span class="visually-hidden">None (completed)</span>
  </span>
</template>

<style scoped>
.priority {
  display: grid;
  justify-items: start;
  gap: 0.25rem;
}
.priority-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  padding: 0.125rem 0.625rem;
  border-radius: 999px;
  border: 1px solid currentColor;
  font-weight: 600;
  white-space: nowrap;
}
.priority-score {
  font-weight: 400;
  font-variant-numeric: tabular-nums;
}
.priority--HIGH {
  color: var(--color-error);
  border-width: 2px;
}
.priority--MEDIUM {
  color: var(--color-pending);
}
.priority--LOW {
  color: var(--color-muted);
  border-style: dashed;
}
.at-risk {
  margin: 0;
  display: flex;
  gap: 0.375rem;
  color: var(--color-error);
  font-size: 0.875rem;
  text-align: left;
}
.finish {
  margin: 0;
  color: var(--color-muted);
  font-size: 0.875rem;
}
/* "Projected finish" may wrap above the date in a tight table column; the date itself never splits. */
.finish time {
  white-space: nowrap;
}
.reasons-toggle {
  min-height: 2.75rem;
  padding: 0.25rem 0.5rem;
  margin-left: -0.5rem;
  border: 0;
  background: none;
  color: var(--color-accent);
  font: inherit;
  font-size: 0.875rem;
  text-decoration: underline;
  cursor: pointer;
}
.reasons {
  margin: 0;
  padding-left: 1.25rem;
  font-size: 0.875rem;
  text-align: left;
}
.muted {
  color: var(--color-muted);
}
</style>
