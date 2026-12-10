import { projectDelivery } from './delivery.js';
import { RULES, scorePriority, withMinimumLevel } from './priority.js';

/**
 * The scorer interface. The order service depends only on this shape, so a model-based or
 * LLM-based scorer can replace the rule-based one without touching the service or the routes:
 *
 *   score(items, { today }) → Promise<Array<{ priority, delivery }>>
 *
 *   items:  [{ order, unitsThrough }], where unitsThrough is the total quantity of all open orders
 *           up to and including this one in queue order (null for COMPLETED orders)
 *   today:  business day 'YYYY-MM-DD' (Asia/Kuala_Lumpur)
 *   result: one entry per item, same order; priority is { score, level, reasons } | null and
 *           delivery is { projectedFinishDate, atRisk, daysLate } | null
 *
 * It is async and batched so that a remote model can score a whole page in one call.
 */
export function createRuleBasedScorer(overrides = {}) {
  const rules = { ...RULES, ...overrides };
  if (!Number.isInteger(rules.dailyCapacity) || rules.dailyCapacity < 1) {
    throw new Error(`dailyCapacity must be a positive integer, got ${rules.dailyCapacity}`);
  }

  const scoreOne = ({ order, unitsThrough }, today) => {
    const delivery = projectDelivery(order, { today, unitsThrough }, rules);
    let priority = scorePriority(order, today, rules);
    if (delivery?.atRisk) {
      const days = `${delivery.daysLate} day${delivery.daysLate === 1 ? '' : 's'}`;
      priority = withMinimumLevel(priority, rules.minimumLevel.atRisk, `Projected ${days} late`);
    }
    return { priority, delivery };
  };

  return {
    async score(items, { today }) {
      return items.map((item) => scoreOne(item, today));
    },
  };
}

/** Parses DAILY_CAPACITY. Unset or empty uses the default; anything else must be a positive integer. */
export function dailyCapacityFromEnv(raw) {
  if (raw === undefined || raw === '') return RULES.dailyCapacity;
  if (!/^[1-9]\d*$/.test(raw)) throw new Error(`DAILY_CAPACITY must be a positive integer, got "${raw}"`);
  return Number(raw);
}
