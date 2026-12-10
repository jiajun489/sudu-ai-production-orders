import { InvalidTransitionError, NotFoundError, ValidationError, VersionConflictError, zodIssues } from '../errors.js';
import { addYears, businessDate, systemClock } from '../lib/clock.js';
import { createOrderRepository } from './order.repository.js';
import { createOrderBody } from './order.schemas.js';
import { createRuleBasedScorer } from './scorer.js';
import { TRANSITIONS, canTransition } from './status.js';

const notFound = (id) => new NotFoundError(`Order ${id} not found`, { id });

const versionConflict = (current) =>
  new VersionConflictError('Order was modified by someone else; reload and retry', {
    currentVersion: current.version,
    currentStatus: current.status,
  });

/** The furthest due date accepted, in years after today (Asia/Kuala_Lumpur). */
export const MAX_DUE_YEARS = 5;

const formatOrderNo = (day, seq) => `PO-${day.replaceAll('-', '')}-${String(seq).padStart(4, '0')}`;

/** @param scorer see scorer.js for the interface; the rule-based scorer is the default. */
export function createOrderService({ db, clock = systemClock, scorer = createRuleBasedScorer() }) {
  const inTransaction = (fn) => db.transaction((trx) => fn(createOrderRepository(trx)));

  /**
   * Adds the derived fields to `{ order, unitsThrough }` items. Priority and delivery are computed
   * on every read and never stored: both depend on today's date and on the rest of the queue.
   */
  async function present(items) {
    const assessments = await scorer.score(items, { today: businessDate(clock.now()) });
    return items.map(({ order }, i) => ({
      ...order,
      allowedTransitions: TRANSITIONS[order.status],
      priority: assessments[i].priority,
      delivery: assessments[i].delivery,
    }));
  }

  // Runs after commit, outside the transaction, so a slow (e.g. remote) scorer never holds locks.
  const presentById = async (id) => (await present([await createOrderRepository(db).findQueued(id)]))[0];

  return {
    async list({ status, page, limit }) {
      const { rows, total } = await createOrderRepository(db).list({
        status,
        limit,
        offset: (page - 1) * limit,
      });
      return { data: await present(rows), meta: { page, limit, total } };
    },

    async create(input) {
      // The service must not trust its caller: without this, SQLite stores quantity 1.5 as-is
      // and quantity 0 surfaces as a raw CHECK-constraint error (HTTP 500).
      const parsed = createOrderBody.safeParse(input);
      if (!parsed.success) throw new ValidationError('Invalid request', zodIssues(parsed.error));
      const { productName, quantity, dueDate } = parsed.data;

      const now = clock.now();
      const today = businessDate(now);
      if (dueDate < today) {
        throw new ValidationError('Due date cannot be in the past', [
          { path: 'dueDate', message: `Must be on or after ${today} (Asia/Kuala_Lumpur)` },
        ]);
      }
      const latest = addYears(today, MAX_DUE_YEARS);
      if (dueDate > latest) {
        throw new ValidationError(`Due date cannot be more than ${MAX_DUE_YEARS} years ahead`, [
          { path: 'dueDate', message: `Must be on or before ${latest} (Asia/Kuala_Lumpur)` },
        ]);
      }
      const timestamp = now.toISOString();

      const id = await inTransaction(async (repo) => {
        const orderNo = formatOrderNo(today, await repo.nextOrderSeq(today));
        await repo.insert({
          orderNo,
          productName,
          quantity,
          dueDate,
          status: 'PENDING',
          version: 1,
          createdAt: timestamp,
          updatedAt: timestamp,
        });
        const order = await repo.findByOrderNo(orderNo);
        await repo.insertStatusEvent({ orderId: order.id, fromStatus: null, toStatus: 'PENDING', createdAt: timestamp });
        return order.id;
      });
      return presentById(id);
    },

    async updateStatus(id, { status: target, version }) {
      await inTransaction(async (repo) => {
        const current = await repo.findById(id);
        if (!current) throw notFound(id);
        if (current.status === target) return; // idempotent; version deliberately not checked
        if (current.version !== version) throw versionConflict(current);
        if (!canTransition(current.status, target)) {
          throw new InvalidTransitionError(`Cannot change status from ${current.status} to ${target}`, {
            from: current.status,
            to: target,
            allowedTransitions: TRANSITIONS[current.status],
          });
        }

        const updatedAt = clock.now().toISOString();
        const changed = await repo.updateStatus({ id, version, status: target, updatedAt });
        if (changed === 0) {
          // Lost a race after our read. Same rule order as above: target already reached wins.
          const fresh = await repo.findById(id);
          if (fresh?.status === target) return;
          if (!fresh) throw notFound(id);
          throw versionConflict(fresh);
        }

        await repo.insertStatusEvent({ orderId: id, fromStatus: current.status, toStatus: target, createdAt: updatedAt });
      });
      return presentById(id);
    },
  };
}
