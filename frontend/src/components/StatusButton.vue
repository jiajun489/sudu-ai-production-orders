<script setup>
import { nextTick, ref, useId } from 'vue';
import { CONFIRM_TARGETS, actionLabel } from '../orders/status.js';

const props = defineProps({
  order: { type: Object, required: true },
  pending: { type: Boolean, default: false },
});
// select(target, triggerButton): the trigger lets the parent restore focus once the order re-renders.
const emit = defineEmits(['select']);

const dialog = ref(null);
const cancelButton = ref(null);
const titleId = useId();
const descriptionId = useId();
const confirmTarget = ref(null);
let trigger = null;
let confirmed = false;

const ariaLabel = (target) => `${actionLabel(target)}, order ${props.order.orderNo}`;
const needsConfirm = () => props.order.allowedTransitions.some((t) => CONFIRM_TARGETS.includes(t));

// aria-disabled rather than disabled: a disabled button drops focus while the request is in flight.
async function onClick(target, event) {
  if (props.pending) return;
  const button = event.currentTarget;
  if (!CONFIRM_TARGETS.includes(target)) return emit('select', target, button);

  trigger = button;
  confirmed = false;
  confirmTarget.value = target;
  dialog.value.showModal();
  await nextTick();
  cancelButton.value.focus(); // least destructive choice first
}

function close(ok) {
  confirmed = ok;
  dialog.value.close();
}

// Fires for Cancel, Confirm and Escape alike, so focus always goes back to the trigger.
function onClose() {
  const button = trigger;
  trigger = null;
  button?.focus();
  if (confirmed) emit('select', confirmTarget.value, button);
}

// showModal() makes the page inert, but Tab can still leave for the browser's own UI. Keep it in the dialog.
function trapTab(event) {
  if (event.key !== 'Tab') return;
  const focusable = [...dialog.value.querySelectorAll('button:not([disabled])')];
  const first = focusable[0];
  const last = focusable.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}
</script>

<template>
  <button
    v-for="target in order.allowedTransitions"
    :key="target"
    type="button"
    class="status-button"
    :aria-label="ariaLabel(target)"
    :aria-disabled="pending ? 'true' : undefined"
    :aria-haspopup="CONFIRM_TARGETS.includes(target) ? 'dialog' : undefined"
    @click="onClick(target, $event)"
  >
    {{ actionLabel(target) }}
  </button>

  <dialog
    v-if="needsConfirm()"
    ref="dialog"
    class="confirm-dialog"
    :aria-labelledby="titleId"
    :aria-describedby="descriptionId"
    @keydown="trapTab"
    @close="onClose"
  >
    <h2 :id="titleId" class="confirm-title">Complete order {{ order.orderNo }}?</h2>
    <p :id="descriptionId">A completed order is final. Its status can't be changed afterwards.</p>
    <div class="confirm-actions">
      <button ref="cancelButton" type="button" class="secondary-button" @click="close(false)">Cancel</button>
      <button type="button" class="primary-button" @click="close(true)">Complete order</button>
    </div>
  </dialog>
</template>

<style scoped>
.status-button {
  min-height: 2.75rem;
  padding: 0.375rem 0.75rem;
  border: 1px solid var(--color-accent);
  border-radius: 0.375rem;
  background: var(--color-surface);
  color: var(--color-accent);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.status-button:hover:not([aria-disabled='true']) {
  background: var(--color-accent);
  color: var(--color-on-accent);
}
.status-button[aria-disabled='true'] {
  opacity: 0.6;
  cursor: progress;
}
.confirm-dialog {
  max-width: min(28rem, calc(100vw - 2rem));
  padding: 1.25rem;
  border: 1px solid var(--color-border-strong);
  border-radius: 0.5rem;
  color: var(--color-text);
  text-align: left;
  white-space: normal;
}
.confirm-dialog::backdrop {
  background: rgb(0 0 0 / 0.45);
}
.confirm-title {
  margin: 0 0 0.5rem;
  font-size: 1.125rem;
}
.confirm-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-top: 1rem;
}
</style>
