import { InvalidTransitionError, NotFoundError, ValidationError, VersionConflictError, zodIssues } from '../errors.js';
import { businessDate, systemClock } from '../lib/clock.js';
import { createOrderRepository } from './order.repository.js';
import { createOrderBody } from './order.schemas.js';
import { TRANSITIONS, canTransition } from './status.js';

const present = (order) => ({ ...order, allowedTransitions: TRANSITIONS[order.status] });

const notFound = (id) => new NotFoundError(`Order ${id} not found`, { id });

const versionConflict = (current) =>
  new VersionConflictError('Order was modified by someone else; reload and retry', {
    currentVersion: current.version,
    currentStatus: current.status,
  });

const formatOrderNo = (day, seq) => `PO-${day.replaceAll('-', '')}-${String(seq).padStart(4, '0')}`;

export function createOrderService({ db, clock = systemClock }) {
  const inTransaction = (fn) => db.transaction((trx) => fn(createOrderRepository(trx)));

  return {
    async list({ status, page, limit }) {
      const { rows, total } = await createOrderRepository(db).list({
        status,
        limit,
        offset: (page - 1) * limit,
      });
      return { data: rows.map(present), meta: { page, limit, total } };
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
      const timestamp = now.toISOString();

      return inTransaction(async (repo) => {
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
        return present(order);
      });
    },

    async updateStatus(id, { status: target, version }) {
      return inTransaction(async (repo) => {
        const current = await repo.findById(id);
        if (!current) throw notFound(id);
        if (current.status === target) return present(current); // idempotent; version deliberately not checked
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
          if (fresh?.status === target) return present(fresh);
          if (!fresh) throw notFound(id);
          throw versionConflict(fresh);
        }

        await repo.insertStatusEvent({ orderId: id, fromStatus: current.status, toStatus: target, createdAt: updatedAt });
        return present(await repo.findById(id));
      });
    },
  };
}
