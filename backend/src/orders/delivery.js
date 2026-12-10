import { addDays, daysBetween } from '../lib/clock.js';

/**
 * Projects when an open order finishes if production works through the open queue in list order
 * (due date, then id) at a fixed daily capacity, starting today.
 *
 * `unitsThrough` is the total quantity of all open orders up to and including this one. There is
 * no partial-progress tracking, so an IN_PROGRESS order still counts its full quantity.
 *
 * Returns null for COMPLETED orders: they are not in the queue.
 */
export function projectDelivery({ status, dueDate }, { today, unitsThrough }, { dailyCapacity }) {
  if (status === 'COMPLETED') return null;

  const productionDays = Math.ceil(unitsThrough / dailyCapacity);
  const projectedFinishDate = addDays(today, productionDays - 1); // today is production day 1
  const daysLate = Math.max(0, daysBetween(dueDate, projectedFinishDate));
  return { projectedFinishDate, atRisk: daysLate > 0, daysLate };
}
