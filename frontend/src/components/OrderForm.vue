<script setup>
import { computed, nextTick, reactive, ref } from 'vue';
import { useOrdersStore } from '../stores/orders.js';
import { MAX_DUE_YEARS, addYears, businessToday } from '../orders/status.js';

const emit = defineEmits(['notify']);
const store = useOrdersStore();

const FIELDS = ['productName', 'quantity', 'dueDate'];
const MAX_QUANTITY = 1_000_000;

const values = reactive({ productName: '', quantity: '', dueDate: '' });
const errors = reactive({ productName: '', quantity: '', dueDate: '' });
const formError = ref('');
const submitting = ref(false);
const inputs = { productName: ref(null), quantity: ref(null), dueDate: ref(null) };
const submitButton = ref(null);

/** An error describes the value it was raised for; once the user edits that value, drop it. */
const onEdit = (field) => {
  errors[field] = '';
};
const today = computed(() => businessToday());
const latestDue = computed(() => addYears(today.value, MAX_DUE_YEARS));

/** IDs for aria-describedby: the hint (if any) plus the error (only while one is shown). */
const describedBy = (field, hasHint = false) =>
  [hasHint && `${field}-hint`, errors[field] && `${field}-error`].filter(Boolean).join(' ') || undefined;

// Client checks mirror the API's zod schema; the server remains the authority.
function validate() {
  const name = values.productName.trim();
  errors.productName = !name ? 'Enter a product name.' : name.length > 200 ? 'Use 200 characters or fewer.' : '';

  const q = String(values.quantity).trim();
  errors.quantity = !q
    ? 'Enter a quantity.'
    : !/^\d+$/.test(q) || Number(q) < 1
      ? 'Enter a whole number of 1 or more.'
      : Number(q) > MAX_QUANTITY
        ? `Enter ${MAX_QUANTITY.toLocaleString()} or less.`
        : '';

  errors.dueDate = !values.dueDate
    ? 'Choose a due date.'
    : values.dueDate < today.value
      ? `Choose ${today.value} or later.`
      : values.dueDate > latestDue.value
        ? `Choose ${latestDue.value} or earlier (up to ${MAX_DUE_YEARS} years ahead).`
        : '';

  return FIELDS.every((f) => !errors[f]);
}

// The submit button is disabled while saving, which drops its focus. Always put focus somewhere useful.
async function focusAfterSubmit(succeeded) {
  await nextTick();
  const field = succeeded ? 'productName' : FIELDS.find((f) => errors[f]);
  (field ? inputs[field].value : submitButton.value)?.focus();
}

function errorCount() {
  return FIELDS.filter((f) => errors[f]).length;
}

async function onSubmit() {
  if (submitting.value) return;
  formError.value = '';
  if (!validate()) {
    const n = errorCount();
    emit('notify', { type: 'error', text: `The order was not created: fix ${n} ${n === 1 ? 'field' : 'fields'}.` });
    return focusAfterSubmit(false);
  }

  submitting.value = true;
  try {
    const order = await store.createOrder({
      productName: values.productName.trim(),
      quantity: Number(values.quantity),
      dueDate: values.dueDate,
    });
    Object.assign(values, { productName: '', quantity: '', dueDate: '' });
    emit('notify', { type: 'success', text: `Order ${order.orderNo} created.` });
    submitting.value = false;
    focusAfterSubmit(true);
  } catch (err) {
    applyServerErrors(err);
    emit('notify', { type: 'error', text: `The order was not created: ${formError.value || 'fix the highlighted fields.'}` });
    submitting.value = false;
    focusAfterSubmit(false);
  }
}

function applyServerErrors(err) {
  const unmatched = [];
  if (err.code === 'VALIDATION_ERROR' && Array.isArray(err.details)) {
    for (const { path, message } of err.details) {
      if (FIELDS.includes(path)) errors[path] = message;
      else unmatched.push(message);
    }
  }
  const fieldErrorShown = FIELDS.some((f) => errors[f]);
  formError.value = unmatched.join(' ') || (fieldErrorShown ? '' : err.message);
}
</script>

<template>
  <form class="order-form" novalidate @submit.prevent="onSubmit">
    <p v-if="formError" id="order-form-error" class="field-error form-error">
      <span aria-hidden="true">⚠</span> {{ formError }}
    </p>

    <div class="field">
      <label for="productName">Product name</label>
      <input
        id="productName"
        :ref="inputs.productName"
        v-model="values.productName"
        @input="onEdit('productName')"
        type="text"
        maxlength="200"
        autocomplete="off"
        required
        :aria-invalid="errors.productName ? 'true' : undefined"
        :aria-describedby="describedBy('productName')"
      />
      <p v-if="errors.productName" id="productName-error" class="field-error">
        <span aria-hidden="true">⚠</span> {{ errors.productName }}
      </p>
    </div>

    <div class="field">
      <label for="quantity">Quantity</label>
      <input
        id="quantity"
        :ref="inputs.quantity"
        v-model="values.quantity"
        @input="onEdit('quantity')"
        type="number"
        inputmode="numeric"
        min="1"
        :max="MAX_QUANTITY"
        step="1"
        required
        :aria-invalid="errors.quantity ? 'true' : undefined"
        :aria-describedby="describedBy('quantity')"
      />
      <p v-if="errors.quantity" id="quantity-error" class="field-error">
        <span aria-hidden="true">⚠</span> {{ errors.quantity }}
      </p>
    </div>

    <div class="field">
      <label for="dueDate">Due date</label>
      <p id="dueDate-hint" class="hint">Today or up to {{ MAX_DUE_YEARS }} years ahead, Malaysia time.</p>
      <input
        id="dueDate"
        :ref="inputs.dueDate"
        v-model="values.dueDate"
        @input="onEdit('dueDate')"
        type="date"
        :min="today"
        :max="latestDue"
        required
        :aria-invalid="errors.dueDate ? 'true' : undefined"
        :aria-describedby="describedBy('dueDate', true)"
      />
      <p v-if="errors.dueDate" id="dueDate-error" class="field-error">
        <span aria-hidden="true">⚠</span> {{ errors.dueDate }}
      </p>
    </div>

    <div class="form-actions">
      <button ref="submitButton" type="submit" class="primary-button" :disabled="submitting">
        {{ submitting ? 'Creating…' : 'Create order' }}
      </button>
    </div>
  </form>
</template>

<style scoped>
.order-form {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  gap: 1rem;
  align-items: start;
}
.form-error,
.form-actions {
  grid-column: 1 / -1;
}
.field {
  display: grid;
  gap: 0.25rem;
}
label {
  font-weight: 600;
}
.hint {
  margin: 0;
  font-size: 0.875rem;
  color: var(--color-muted);
}
input {
  min-height: 2.75rem;
  padding: 0.5rem 0.625rem;
  border: 1px solid var(--color-border-strong);
  border-radius: 0.375rem;
  font: inherit;
  background: var(--color-surface);
  color: inherit;
}
input[aria-invalid='true'] {
  border: 2px solid var(--color-error);
}
.field-error {
  margin: 0;
  color: var(--color-error);
  font-size: 0.875rem;
  font-weight: 600;
}
</style>
