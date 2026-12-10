import { daysBetween } from '../lib/clock.js';

/** Every weight and threshold of the rule-based scorer. Nothing else in the code hard-codes one. */
export const RULES = Object.freeze({
  weights: Object.freeze({ urgency: 0.6, volume: 0.4 }),
  urgencyHorizonDays: 30, // due this many days out or later: urgency 0
  volumeCeiling: 1_000_000, // quantity scored as volume 1 (also the API's maximum quantity)
  largeQuantity: 1_000, // reasons call quantities from here up "Large", and lower ones "low volume"
  levels: Object.freeze({ HIGH: 70, MEDIUM: 40 }), // minimum score for each level; below MEDIUM is LOW
  // Level floors that override the score. At-risk stops at MEDIUM: with a long backlog many orders
  // are at risk at once, and HIGH would stop meaning anything.
  minimumLevel: Object.freeze({ overdue: 'HIGH', atRisk: 'MEDIUM' }),
  dailyCapacity: 1_000, // units per day for the delivery projection; DAILY_CAPACITY overrides it
});

const RANK = { LOW: 0, MEDIUM: 1, HIGH: 2 };

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function dueReason(daysLeft) {
  if (daysLeft < 0) return `Overdue by ${plural(-daysLeft, 'day')}`;
  if (daysLeft === 0) return 'Due today';
  if (daysLeft === 1) return 'Due tomorrow';
  return `Due in ${daysLeft} days`;
}

/**
 * Raises `priority` to at least `minimum`, explaining the override by suffixing `reason`, so a
 * score of 67 shown as HIGH reads as intended. The score itself never changes.
 */
export function withMinimumLevel(priority, minimum, reason) {
  if (RANK[priority.level] >= RANK[minimum]) return { ...priority, reasons: [...priority.reasons, reason] };
  return { ...priority, level: minimum, reasons: [...priority.reasons, `${reason}: raised to ${minimum}`] };
}

/**
 * Rule-based priority for one order on business day `today` ('YYYY-MM-DD', Asia/Kuala_Lumpur).
 * Returns null for COMPLETED orders: there is nothing left to prioritise.
 */
export function scorePriority({ quantity, dueDate, status }, today, rules = RULES) {
  if (status === 'COMPLETED') return null;

  const daysLeft = daysBetween(today, dueDate);
  const urgency = clamp01(1 - daysLeft / rules.urgencyHorizonDays);
  // Log scale: 10 → 100 units is as big a step as 10,000 → 100,000. Linear would leave every
  // order under ~50,000 units with almost no volume score at all.
  const volume = clamp01(Math.log10(quantity) / Math.log10(rules.volumeCeiling));
  const score = Math.round(100 * (rules.weights.urgency * urgency + rules.weights.volume * volume));
  const level = score >= rules.levels.HIGH ? 'HIGH' : score >= rules.levels.MEDIUM ? 'MEDIUM' : 'LOW';

  let priority = { score, level, reasons: [] };
  priority = daysLeft < 0
    ? withMinimumLevel(priority, rules.minimumLevel.overdue, dueReason(daysLeft))
    : { ...priority, reasons: [dueReason(daysLeft)] };
  // Always explain the volume part (40% of the score), small orders included.
  const units = quantity.toLocaleString('en-US');
  priority.reasons.push(quantity >= rules.largeQuantity ? `Large quantity (${units})` : `Quantity ${units} (low volume)`);
  return priority;
}
