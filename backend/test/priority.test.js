import { describe, expect, it } from 'vitest';
import { addDays, daysBetween } from '../src/lib/clock.js';
import { projectDelivery } from '../src/orders/delivery.js';
import { RULES, scorePriority } from '../src/orders/priority.js';
import { createRuleBasedScorer, dailyCapacityFromEnv } from '../src/orders/scorer.js';

const TODAY = '2026-12-10';
const due = (days) => addDays(TODAY, days);
const open = (quantity, daysLeft, status = 'PENDING') => ({ quantity, dueDate: due(daysLeft), status });

describe('calendar helpers', () => {
  it.each([
    ['2026-12-10', '2026-12-10', 0],
    ['2026-12-10', '2026-12-11', 1],
    ['2026-12-10', '2026-12-09', -1],
    ['2026-12-31', '2027-01-01', 1], // year boundary
    ['2028-02-28', '2028-03-01', 2], // leap year
  ])('daysBetween(%s, %s) = %i', (from, to, days) => {
    expect(daysBetween(from, to)).toBe(days);
    expect(addDays(from, days)).toBe(to);
  });
});

describe('scorePriority', () => {
  // Expected scores are hand-checked against 60 − 2·days + (20/3)·log10(quantity), clamped.
  it.each([
    // urgency boundaries
    ['due today, 1 unit', open(1, 0), 60, 'MEDIUM', ['Due today', 'Quantity 1 (low volume)']],
    ['due tomorrow', open(1, 1), 58, 'MEDIUM', ['Due tomorrow', 'Quantity 1 (low volume)']],
    ['due in exactly 30 days: urgency 0', open(1, 30), 0, 'LOW', ['Due in 30 days', 'Quantity 1 (low volume)']],
    ['due in 31 days: urgency stays 0', open(1, 31), 0, 'LOW', ['Due in 31 days', 'Quantity 1 (low volume)']],
    ['due in 15 days: urgency 0.5', open(1_000_000, 15), 70, 'HIGH', ['Due in 15 days', 'Large quantity (1,000,000)']],
    // volume boundaries
    ['1 unit: volume 0', open(1, 30), 0, 'LOW', ['Due in 30 days', 'Quantity 1 (low volume)']],
    ['1,000,000 units: volume 1', open(1_000_000, 0), 100, 'HIGH', ['Due today', 'Large quantity (1,000,000)']],
    ['999 units: low volume', open(999, 30), 20, 'LOW', ['Due in 30 days', 'Quantity 999 (low volume)']],
    ['1,000 units: named as large', open(1_000, 30), 20, 'LOW', ['Due in 30 days', 'Large quantity (1,000)']],
    // level thresholds
    ['score 70: HIGH', open(32, 0), 70, 'HIGH', ['Due today', 'Quantity 32 (low volume)']],
    ['score 69: MEDIUM', open(22, 0), 69, 'MEDIUM', ['Due today', 'Quantity 22 (low volume)']],
    ['score 40: MEDIUM', open(1_000_000, 30), 40, 'MEDIUM', ['Due in 30 days', 'Large quantity (1,000,000)']],
    ['score 39: LOW', open(700_000, 30), 39, 'LOW', ['Due in 30 days', 'Large quantity (700,000)']],
    // overdue: urgency is capped at 1, and the level is raised to HIGH without changing the score
    ['overdue 10-unit order: 67 raised to HIGH', open(10, -1), 67, 'HIGH', ['Overdue by 1 day: raised to HIGH', 'Quantity 10 (low volume)']],
    ['overdue 1-unit order: 60 raised to HIGH', open(1, -5), 60, 'HIGH', ['Overdue by 5 days: raised to HIGH', 'Quantity 1 (low volume)']],
    ['overdue and already HIGH: no raise', open(1_000_000, -3), 100, 'HIGH', ['Overdue by 3 days', 'Large quantity (1,000,000)']],
    ['IN_PROGRESS is scored like PENDING', open(10, 10, 'IN_PROGRESS'), 47, 'MEDIUM', ['Due in 10 days', 'Quantity 10 (low volume)']],
  ])('%s', (_, order, score, level, reasons) => {
    expect(scorePriority(order, TODAY)).toEqual({ score, level, reasons });
  });

  it('returns null for a COMPLETED order', () => {
    expect(scorePriority(open(10, -1, 'COMPLETED'), TODAY)).toBeNull();
  });

  it('reads every weight and threshold from the config it is given', () => {
    const rules = { ...RULES, weights: { urgency: 1, volume: 0 }, levels: { HIGH: 90, MEDIUM: 10 } };
    expect(scorePriority(open(1_000_000, 0), TODAY, rules)).toMatchObject({ score: 100, level: 'HIGH' });
    expect(scorePriority(open(1_000_000, 15), TODAY, rules)).toMatchObject({ score: 50, level: 'MEDIUM' });
  });
});

describe('projectDelivery', () => {
  const project = (order, unitsThrough, dailyCapacity = 1_000) =>
    projectDelivery(order, { today: TODAY, unitsThrough }, { dailyCapacity });

  it.each([
    ['fits in today', 1, 0, { projectedFinishDate: TODAY, atRisk: false, daysLate: 0 }],
    ['exactly one day of capacity finishes today', 1_000, 0, { projectedFinishDate: TODAY, atRisk: false, daysLate: 0 }],
    ['one unit over spills into tomorrow', 1_001, 0, { projectedFinishDate: due(1), atRisk: true, daysLate: 1 }],
    ['finishes on the due date: on time', 3_000, 2, { projectedFinishDate: due(2), atRisk: false, daysLate: 0 }],
    ['finishes 3 days after the due date', 6_000, 2, { projectedFinishDate: due(5), atRisk: true, daysLate: 3 }],
    ['already overdue: late from today', 10, -2, { projectedFinishDate: TODAY, atRisk: true, daysLate: 2 }],
  ])('%s', (_, unitsThrough, daysLeft, expected) => {
    expect(project(open(10, daysLeft), unitsThrough)).toEqual(expected);
  });

  it('returns null for a COMPLETED order', () => {
    expect(project(open(10, 5, 'COMPLETED'), null)).toBeNull();
  });

  it('changes with the daily capacity', () => {
    expect(project(open(10, 3), 5_000, 1_000)).toMatchObject({ atRisk: true, daysLate: 1 });
    expect(project(open(10, 3), 5_000, 2_500)).toMatchObject({ projectedFinishDate: due(1), atRisk: false });
  });
});

describe('createRuleBasedScorer', () => {
  const scoreOne = async (order, unitsThrough, overrides) =>
    (await createRuleBasedScorer(overrides).score([{ order, unitsThrough }], { today: TODAY }))[0];

  it('adds the projected lateness as a reason without changing the score', async () => {
    const order = open(10, 10);
    const { priority, delivery } = await scoreOne(order, 13_000); // 13 production days: finishes day 12, due day 10
    expect(delivery).toEqual({ projectedFinishDate: due(12), atRisk: true, daysLate: 2 });
    expect(priority).toEqual({ ...scorePriority(order, TODAY), reasons: ['Due in 10 days', 'Quantity 10 (low volume)', 'Projected 2 days late'] });
  });

  it('raises an at-risk LOW order to MEDIUM, and says so', async () => {
    const order = open(10, 25);
    expect(scorePriority(order, TODAY)).toMatchObject({ score: 17, level: 'LOW' }); // guards the fixture
    const { priority } = await scoreOne(order, 30_000); // 30 production days: finishes day 29, due day 25
    expect(priority).toEqual({ score: 17, level: 'MEDIUM', reasons: ['Due in 25 days', 'Quantity 10 (low volume)', 'Projected 4 days late: raised to MEDIUM'] });
  });

  it('never raises an at-risk order above MEDIUM', async () => {
    const { priority } = await scoreOne(open(10, 25), 1_000_000);
    expect(priority.level).toBe('MEDIUM');
  });

  it('applies both overrides to an overdue order: HIGH wins', async () => {
    const { priority } = await scoreOne(open(10, -1), 10);
    expect(priority).toEqual({
      score: 67,
      level: 'HIGH',
      reasons: ['Overdue by 1 day: raised to HIGH', 'Quantity 10 (low volume)', 'Projected 1 day late'],
    });
  });

  it('returns null priority and delivery for a COMPLETED order', async () => {
    expect(await scoreOne(open(10, 5, 'COMPLETED'), null)).toEqual({ priority: null, delivery: null });
  });

  it('uses the configured daily capacity', async () => {
    expect((await scoreOne(open(10, 1), 1_500)).delivery.atRisk).toBe(false);
    expect((await scoreOne(open(10, 1), 1_500, { dailyCapacity: 500 })).delivery).toMatchObject({ atRisk: true, daysLate: 1 });
  });

  it.each([0, -1, 1.5, '1000'])('rejects dailyCapacity %j', (dailyCapacity) => {
    expect(() => createRuleBasedScorer({ dailyCapacity })).toThrow(/dailyCapacity/);
  });
});

describe('dailyCapacityFromEnv', () => {
  it.each([
    [undefined, 1_000],
    ['', 1_000],
    ['250', 250],
  ])('%j → %i', (raw, expected) => {
    expect(dailyCapacityFromEnv(raw)).toBe(expected);
  });

  it.each(['0', '-5', '1.5', 'abc', '1e3', ' 100'])('rejects %j', (raw) => {
    expect(() => dailyCapacityFromEnv(raw)).toThrow(/DAILY_CAPACITY/);
  });
});
