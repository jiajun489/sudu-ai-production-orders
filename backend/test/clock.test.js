import { describe, expect, it } from 'vitest';
import { businessDate, clockFromEnv, systemClock } from '../src/lib/clock.js';

describe('clockFromEnv', () => {
  it.each([{}, { TEST_TODAY: '' }, { NODE_ENV: 'production' }])('uses the real clock for %j', (env) => {
    expect(clockFromEnv(env)).toBe(systemClock);
  });

  it('freezes at 10:00 Asia/Kuala_Lumpur on TEST_TODAY when NODE_ENV=test', () => {
    const clock = clockFromEnv({ NODE_ENV: 'test', TEST_TODAY: '2026-12-10' });
    expect(clock.now().toISOString()).toBe('2026-12-10T02:00:00.000Z');
    expect(businessDate(clock.now())).toBe('2026-12-10');
  });

  it.each([undefined, 'production', 'development', ''])('refuses TEST_TODAY when NODE_ENV is %j', (NODE_ENV) => {
    expect(() => clockFromEnv({ NODE_ENV, TEST_TODAY: '2026-12-10' })).toThrow(/only allowed when NODE_ENV=test/);
  });

  it.each(['2026-02-30', '10/12/2026', '2026-12-1', 'today'])('refuses TEST_TODAY=%j', (TEST_TODAY) => {
    expect(() => clockFromEnv({ NODE_ENV: 'test', TEST_TODAY })).toThrow(/real YYYY-MM-DD date/);
  });
});
