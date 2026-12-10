import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import OrderDashboard from '../src/components/OrderDashboard.vue';
import OrderForm from '../src/components/OrderForm.vue';
import OrderTable from '../src/components/OrderTable.vue';
import PriorityCell from '../src/components/PriorityCell.vue';
import StatusButton from '../src/components/StatusButton.vue';
import { addYears, businessToday } from '../src/orders/status.js';
import { deferred, json, order, stubFetch } from './helpers.js';

let fetch;
let pinia;
beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  fetch = stubFetch();
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const page = (orders) => json(200, { data: orders, meta: { page: 1, limit: 20, total: orders.length } });

describe('StatusButton', () => {
  const mountButtons = (overrides = {}, props = {}) =>
    mount(StatusButton, { props: { order: order(overrides), ...props }, attachTo: document.body });
  const buttonTexts = (w) => w.findAll('button.status-button').map((b) => b.text());

  it('renders exactly the order\'s allowedTransitions, whatever its status', () => {
    expect(buttonTexts(mountButtons({ status: 'PENDING', allowedTransitions: ['IN_PROGRESS'] }))).toEqual(['Start']);
    expect(buttonTexts(mountButtons({ status: 'IN_PROGRESS', allowedTransitions: ['PENDING', 'COMPLETED'] }))).toEqual([
      'Pause',
      'Complete',
    ]);
    expect(buttonTexts(mountButtons({ status: 'COMPLETED', allowedTransitions: [] }))).toEqual([]);
    // The server, not the client, decides: an unusual list is rendered as given.
    expect(buttonTexts(mountButtons({ status: 'PENDING', allowedTransitions: ['COMPLETED'] }))).toEqual(['Complete']);
  });

  it('starts each aria-label with the visible text and names the order', () => {
    const w = mountButtons({ orderNo: 'PO-20261210-0001', allowedTransitions: ['PENDING', 'COMPLETED'] });
    const labels = w.findAll('button.status-button').map((b) => b.attributes('aria-label'));
    expect(labels).toEqual(['Pause, order PO-20261210-0001', 'Complete, order PO-20261210-0001']);
  });

  it('emits Start and Pause immediately, without a dialog', async () => {
    const w = mountButtons({ allowedTransitions: ['IN_PROGRESS'] });
    await w.get('button.status-button').trigger('click');
    expect(w.emitted('select')[0][0]).toBe('IN_PROGRESS');
    expect(w.find('dialog').exists()).toBe(false);
  });

  describe('Complete', () => {
    const inProgress = () => mountButtons({ status: 'IN_PROGRESS', allowedTransitions: ['PENDING', 'COMPLETED'] });
    const openDialog = async (w) => {
      const trigger = w.findAll('button.status-button')[1];
      trigger.element.focus();
      await trigger.trigger('click');
      await flushPromises();
      return trigger;
    };

    it('opens a labelled confirmation dialog with focus on Cancel, and emits nothing yet', async () => {
      const w = inProgress();
      const trigger = await openDialog(w);
      const dialog = w.get('dialog');
      expect(trigger.attributes('aria-haspopup')).toBe('dialog');
      expect(dialog.attributes('open')).toBeDefined();
      expect(w.get(`#${dialog.attributes('aria-labelledby')}`).text()).toBe('Complete order PO-20261210-0001?');
      expect(w.find(`#${dialog.attributes('aria-describedby')}`).exists()).toBe(true);
      expect(document.activeElement.textContent.trim()).toBe('Cancel');
      expect(w.emitted('select')).toBeUndefined();
    });

    it('Cancel closes, returns focus to the trigger and emits nothing', async () => {
      const w = inProgress();
      const trigger = await openDialog(w);
      await w.findAll('dialog button').find((b) => b.text() === 'Cancel').trigger('click');
      expect(w.get('dialog').attributes('open')).toBeUndefined();
      expect(document.activeElement).toBe(trigger.element);
      expect(w.emitted('select')).toBeUndefined();
    });

    it('Confirm closes, returns focus to the trigger and emits COMPLETED with it', async () => {
      const w = inProgress();
      const trigger = await openDialog(w);
      await w.findAll('dialog button').find((b) => b.text() === 'Complete order').trigger('click');
      expect(document.activeElement).toBe(trigger.element);
      expect(w.emitted('select')[0]).toEqual(['COMPLETED', trigger.element]);
    });

    it('traps Tab and Shift+Tab inside the dialog', async () => {
      const w = inProgress();
      await openDialog(w);
      const [cancel, confirm] = w.findAll('dialog button');
      confirm.element.focus();
      await w.get('dialog').trigger('keydown', { key: 'Tab' });
      expect(document.activeElement).toBe(cancel.element);
      await w.get('dialog').trigger('keydown', { key: 'Tab', shiftKey: true });
      expect(document.activeElement).toBe(confirm.element);
    });

    it('does nothing while the order is saving', async () => {
      const w = mountButtons({ allowedTransitions: ['COMPLETED'] }, { pending: true });
      await w.get('button.status-button').trigger('click');
      expect(w.get('dialog').attributes('open')).toBeUndefined();
      expect(w.emitted('select')).toBeUndefined();
    });
  });
});

describe('PriorityCell', () => {
  const mountCell = (overrides = {}) => mount(PriorityCell, { props: { order: order(overrides) }, attachTo: document.body });
  const atRisk = {
    priority: { score: 17, level: 'MEDIUM', reasons: ['Due in 25 days', 'Projected 4 days late: raised to MEDIUM'] },
    delivery: { projectedFinishDate: '2027-01-08', atRisk: true, daysLate: 4 },
  };

  it.each([
    ['HIGH', 'High', '▲'],
    ['MEDIUM', 'Medium', '◆'],
    ['LOW', 'Low', '▽'],
  ])('shows %s as level text, a decorative icon and the score, not color alone', (level, text, icon) => {
    const badge = mountCell({ priority: { score: 82, level, reasons: [] } }).get('[data-priority]');
    expect(badge.text()).toContain(text);
    expect(badge.text()).toContain('82');
    expect(badge.get('.priority-icon').text()).toBe(icon);
    expect(badge.get('.priority-icon').attributes('aria-hidden')).toBe('true');
    expect(badge.get('.visually-hidden').text()).toBe(', score'); // read as "High, score 82"
  });

  it('shows the at-risk indicator with the days late, above the projected finish date', () => {
    const w = mountCell(atRisk);
    const risk = w.get('[data-at-risk]');
    expect(risk.text()).toMatch(/At risk:\s*4 days late/);
    expect(risk.get('[aria-hidden="true"]').text()).toBe('⚠');
    const finish = w.get('[data-finish]');
    expect(finish.text()).toMatch(/Projected finish\s*2027-01-08/);
    expect(finish.get('time').attributes('datetime')).toBe('2027-01-08');
    expect(risk.element.compareDocumentPosition(finish.element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows the projected finish date for an on-time order too, without the at-risk indicator', () => {
    const w = mountCell(); // fixture: on time, finishing 2026-12-10
    expect(w.find('[data-at-risk]').exists()).toBe(false);
    expect(w.get('[data-finish]').text()).toMatch(/Projected finish\s*2026-12-10/);
  });

  it('reveals the reasons with a disclosure button that names its order and the list it controls', async () => {
    const w = mountCell({ orderNo: 'PO-20261210-0007', ...atRisk });
    const toggle = w.get('button.reasons-toggle');
    const list = w.get(`#${toggle.attributes('aria-controls')}`);
    expect(toggle.attributes('aria-label')).toBe('Reasons, order PO-20261210-0007');
    expect(toggle.text()).toContain('Reasons'); // the accessible name starts with the visible text
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect(list.attributes('hidden')).toBeDefined();

    toggle.element.focus();
    await toggle.trigger('click'); // a native <button>: Enter and Space fire click
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(list.attributes('hidden')).toBeUndefined();
    expect(list.findAll('li').map((li) => li.text())).toEqual(atRisk.priority.reasons);
    expect(document.activeElement).toBe(toggle.element);

    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect(list.attributes('hidden')).toBeDefined();
  });

  it('shows a dash with a text alternative for a completed order', () => {
    const w = mountCell({ status: 'COMPLETED', allowedTransitions: [], priority: null, delivery: null });
    expect(w.find('[data-priority]').exists()).toBe(false);
    expect(w.find('button').exists()).toBe(false);
    expect(w.find('[data-finish]').exists()).toBe(false);
    expect(w.get('[data-priority-none] .visually-hidden').text()).toBe('None (completed)');
  });
});

describe('OrderForm', () => {
  const mountForm = () => mount(OrderForm, { global: { plugins: [pinia] }, attachTo: document.body });

  it('labels every input', () => {
    const w = mountForm();
    for (const input of w.findAll('input')) {
      expect(w.find(`label[for="${input.attributes('id')}"]`).exists()).toBe(true);
    }
  });

  it('marks invalid fields and links each error message via aria-describedby', async () => {
    const w = mountForm();
    await w.get('#quantity').setValue('1.5');
    await w.get('form').trigger('submit');
    await flushPromises();

    for (const id of ['productName', 'quantity', 'dueDate']) {
      const input = w.get(`#${id}`);
      expect(input.attributes('aria-invalid')).toBe('true');
      const ids = input.attributes('aria-describedby').split(' ');
      expect(ids).toContain(`${id}-error`);
      expect(w.get(`#${id}-error`).text()).not.toBe('');
    }
    expect(w.get('#dueDate').attributes('aria-describedby')).toBe('dueDate-hint dueDate-error');
    expect(document.activeElement.id).toBe('productName');
    expect(fetch).not.toHaveBeenCalled();
    expect(w.emitted('notify')[0][0]).toMatchObject({ type: 'error' });
  });

  it('clears a field\'s error as soon as that field is edited, and only that one', async () => {
    const w = mountForm();
    await w.get('form').trigger('submit');
    await flushPromises();
    await w.get('#quantity').setValue('3');
    expect(w.get('#quantity').attributes('aria-invalid')).toBeUndefined();
    expect(w.get('#quantity').attributes('aria-describedby')).toBeUndefined();
    expect(w.find('#quantity-error').exists()).toBe(false);
    expect(w.get('#productName').attributes('aria-invalid')).toBe('true');
  });

  it('disables submit while the request is in flight, then focuses the next entry', async () => {
    const w = mountForm();
    await w.get('#productName').setValue('Widget');
    await w.get('#quantity').setValue('5');
    await w.get('#dueDate').setValue(businessToday());
    const reply = deferred();
    fetch.mockReturnValueOnce(reply.promise);
    fetch.mockResolvedValueOnce(page([order()]));

    await w.get('form').trigger('submit');
    const submit = w.get('button[type=submit]');
    expect(submit.attributes('disabled')).toBeDefined();
    expect(submit.text()).toBe('Creating…');
    await w.get('form').trigger('submit'); // a second submit is ignored
    expect(fetch).toHaveBeenCalledTimes(1);

    reply.resolve(json(201, order()));
    await flushPromises();
    expect(submit.attributes('disabled')).toBeUndefined();
    expect(document.activeElement.id).toBe('productName');
  });

  it('caps the due date at 5 years ahead, in the picker and in validation', async () => {
    const w = mountForm();
    const latest = addYears(businessToday(), 5);
    expect(w.get('#dueDate').attributes('max')).toBe(latest);
    await w.get('#productName').setValue('Widget');
    await w.get('#quantity').setValue('5');
    await w.get('#dueDate').setValue(addYears(businessToday(), 6));
    await w.get('form').trigger('submit');
    await flushPromises();
    expect(w.get('#dueDate').attributes('aria-invalid')).toBe('true');
    expect(w.get('#dueDate-error').text()).toContain(`Choose ${latest} or earlier`);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('shows server validation errors on the matching field', async () => {
    const w = mountForm();
    await w.get('#productName').setValue('Widget');
    await w.get('#quantity').setValue('5');
    await w.get('#dueDate').setValue(businessToday());
    fetch.mockResolvedValueOnce(
      json(400, {
        error: { code: 'VALIDATION_ERROR', message: 'Due date cannot be in the past', details: [{ path: 'dueDate', message: 'Must be on or after X' }] },
      }),
    );
    await w.get('form').trigger('submit');
    await flushPromises();

    expect(w.get('#dueDate').attributes('aria-invalid')).toBe('true');
    expect(w.get('#dueDate-error').text()).toContain('Must be on or after X');
    expect(w.get('#productName').attributes('aria-invalid')).toBeUndefined();
    expect(w.get('#productName').attributes('aria-describedby')).toBeUndefined();
  });
});

describe('OrderDashboard', () => {
  const mountDashboard = async (orders) => {
    fetch.mockResolvedValueOnce(page(orders));
    const w = mount(OrderDashboard, { global: { plugins: [pinia] }, attachTo: document.body });
    await flushPromises();
    return w;
  };

  it('renders a captioned table with column headers', async () => {
    const w = await mountDashboard([order()]);
    expect(w.get('table caption').text()).toContain('Production orders');
    const headers = w.findAll('thead th');
    expect(headers).toHaveLength(7);
    expect(headers.map((th) => th.text())).toContain('Priority');
    for (const th of headers) expect(th.attributes('scope')).toBe('col');
  });

  it('wraps the table in a scroll region named by its caption, not focusable while nothing overflows', async () => {
    const w = await mountDashboard([order()]);
    const region = w.get('[data-table-region]');
    expect(region.attributes('role')).toBe('region');
    expect(region.attributes('tabindex')).toBeUndefined();
    expect(w.get(`#${region.attributes('aria-labelledby')}`).element).toBe(w.get('table caption').element);
    expect(region.get('table').exists()).toBe(true);
  });

  it('makes the scroll region focusable while it overflows, and not once it fits again', async () => {
    let onResize;
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback) { onResize = callback; }
      observe() {}
      disconnect() {}
    });
    const w = await mountDashboard([order()]);
    const region = w.get('[data-table-region]');
    const setWidths = async (scrollWidth, clientWidth) => {
      Object.defineProperty(region.element, 'scrollWidth', { value: scrollWidth, configurable: true });
      Object.defineProperty(region.element, 'clientWidth', { value: clientWidth, configurable: true });
      onResize();
      await nextTick();
    };

    await setWidths(1400, 950);
    expect(region.attributes('tabindex')).toBe('0');
    await setWidths(950, 950);
    expect(region.attributes('tabindex')).toBeUndefined();
  });

  it('never captions an empty page as "Showing 21–20 of 20"', () => {
    const w = mount(OrderTable, {
      global: { plugins: [pinia] },
      props: { orders: [], meta: { page: 2, limit: 20, total: 20 }, statusFilter: 'IN_PROGRESS' },
    });
    expect(w.get('.caption-summary').text()).toBe('No in progress orders on page 2');
  });

  it('shows dueDate exactly as the API sent it', async () => {
    const w = await mountDashboard([order({ dueDate: '2026-12-31' })]);
    const time = w.get('tbody time');
    expect(time.text()).toBe('2026-12-31');
    expect(time.attributes('datetime')).toBe('2026-12-31');
  });

  it('shows status as text with a decorative icon, not color alone', async () => {
    const w = await mountDashboard([order({ status: 'COMPLETED', allowedTransitions: [] })]);
    const status = w.get('tbody [data-status]');
    expect(status.text()).toContain('Completed');
    expect(status.get('.status-icon').attributes('aria-hidden')).toBe('true');
  });

  it('has an empty polite live region on load, then announces outcomes', async () => {
    const w = await mountDashboard([order()]);
    const region = w.get('[aria-live="polite"]');
    expect(region.text()).toBe('');

    fetch.mockResolvedValueOnce(json(200, order({ status: 'IN_PROGRESS', version: 2, allowedTransitions: ['PENDING', 'COMPLETED'] })));
    await w.get('tbody button.status-button').trigger('click');
    await flushPromises();
    expect(region.text()).toContain('Order PO-20261210-0001 moved to In progress.');
  });

  it('shows the optimistic status, then rolls back and announces the error', async () => {
    const w = await mountDashboard([order()]);
    const reply = deferred();
    fetch.mockReturnValueOnce(reply.promise);
    await w.get('tbody button.status-button').trigger('click');
    expect(w.get('tbody [data-status]').text()).toContain('In progress');
    expect(w.get('tbody [data-status]').text()).toContain('(saving…)');

    reply.resolve(json(409, { error: { code: 'INVALID_TRANSITION', message: 'Cannot change status from PENDING to IN_PROGRESS' } }));
    await flushPromises();
    expect(w.get('tbody [data-status]').text()).toContain('Pending');
    expect(w.get('[aria-live="polite"]').text()).toMatch(/Error:.*PO-20261210-0001 was not updated/);
  });

  it('keeps focus on the same order after its button is replaced', async () => {
    const w = await mountDashboard([order()]);
    const btn = w.get('tbody button.status-button');
    btn.element.focus();
    const completed = order({ status: 'COMPLETED', version: 2, allowedTransitions: [], priority: null, delivery: null });
    fetch.mockResolvedValueOnce(json(200, completed));
    fetch.mockResolvedValueOnce(page([completed])); // Complete reloads the page
    await btn.trigger('click');
    await flushPromises();
    expect(document.activeElement).toBe(w.get('tbody [data-status]').element);
  });

  it('keeps focus on the order in the card layout after confirming Complete', async () => {
    const w = await mountDashboard([order({ status: 'IN_PROGRESS', allowedTransitions: ['PENDING', 'COMPLETED'] })]);
    const card = w.get('.orders-cards [data-order]');
    const complete = card.findAll('button.status-button').find((b) => b.text() === 'Complete');
    complete.element.focus();
    await complete.trigger('click');
    await flushPromises();

    const completed = order({ status: 'COMPLETED', version: 2, allowedTransitions: [], priority: null, delivery: null });
    fetch.mockResolvedValueOnce(json(200, completed));
    fetch.mockResolvedValueOnce(page([completed])); // Complete reloads the page
    await card.findAll('dialog button').find((b) => b.text() === 'Complete order').trigger('click');
    await flushPromises();
    expect(card.find('[data-order-actions]').exists()).toBe(false);
    expect(document.activeElement).toBe(card.get('[data-status]').element);
  });

  it('shows priority, the at-risk indicator and the reasons in both the table and the card layout', async () => {
    const w = await mountDashboard([
      order({ delivery: { projectedFinishDate: '2026-12-22', atRisk: true, daysLate: 2 } }),
    ]);
    for (const layout of ['.orders-table', '.orders-cards']) {
      const el = w.get(`${layout} [data-order]`);
      expect(el.get('[data-priority]').text()).toContain('Medium');
      expect(el.get('[data-at-risk]').text()).toContain('2 days late');
      expect(el.get('[data-finish]').text()).toContain('2026-12-22');
      expect(el.find('button.reasons-toggle').exists()).toBe(true);
    }
    // Two instances of the same order must not share the reasons list id.
    const ids = w.findAll('button.reasons-toggle').map((b) => b.attributes('aria-controls'));
    expect(new Set(ids).size).toBe(2);
  });

  it('after a Complete reload drops the order from the page, focuses the order that took its place', async () => {
    const first = order({ id: 1, status: 'IN_PROGRESS', allowedTransitions: ['PENDING', 'COMPLETED'] });
    const second = order({ id: 2, orderNo: 'PO-20261210-0002', status: 'IN_PROGRESS', allowedTransitions: ['PENDING', 'COMPLETED'] });
    const w = await mountDashboard([first, second]);
    const row = w.get('tbody [data-order]');
    const complete = row.findAll('button.status-button').find((b) => b.text() === 'Complete');
    complete.element.focus();
    await complete.trigger('click');
    await flushPromises();

    fetch.mockResolvedValueOnce(json(200, { ...first, status: 'COMPLETED', version: 2, allowedTransitions: [], priority: null, delivery: null }));
    fetch.mockResolvedValueOnce(page([second])); // e.g. under the In progress filter
    await row.findAll('dialog button').find((b) => b.text() === 'Complete order').trigger('click');
    await flushPromises();

    const rows = w.findAll('tbody [data-order]');
    expect(rows).toHaveLength(1);
    expect(document.activeElement).toBe(rows[0].get('[data-order-actions] button').element);
    expect(document.activeElement.getAttribute('aria-label')).toBe('Pause, order PO-20261210-0002');
  });

  it('focuses the empty-state message when a Complete reload leaves the page empty', async () => {
    const only = order({ status: 'IN_PROGRESS', allowedTransitions: ['PENDING', 'COMPLETED'] });
    const w = await mountDashboard([only]);
    const card = w.get('.orders-cards [data-order]');
    const complete = card.findAll('button.status-button').find((b) => b.text() === 'Complete');
    complete.element.focus();
    await complete.trigger('click');
    await flushPromises();

    fetch.mockResolvedValueOnce(json(200, { ...only, status: 'COMPLETED', version: 2, allowedTransitions: [], priority: null, delivery: null }));
    fetch.mockResolvedValueOnce(page([]));
    await card.findAll('dialog button').find((b) => b.text() === 'Complete order').trigger('click');
    await flushPromises();
    expect(document.activeElement).toBe(w.get('.orders-cards [data-empty]').element);
  });

  it('reloads page 1 with the chosen status filter', async () => {
    const w = await mountDashboard([order()]);
    fetch.mockResolvedValueOnce(page([]));
    await w.get('#status-filter').setValue('COMPLETED');
    await flushPromises();
    expect(fetch.mock.calls.at(-1)[0]).toBe('/api/orders?page=1&limit=20&status=COMPLETED');
  });
});
