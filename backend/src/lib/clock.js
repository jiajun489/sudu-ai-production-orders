export const systemClock = { now: () => new Date() };

const KL_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kuala_Lumpur',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Business calendar day as 'YYYY-MM-DD', independent of the server's own TZ. */
export const businessDate = (date) => KL_DATE.format(date);

// Calendar arithmetic on 'YYYY-MM-DD' strings. Date.UTC on the parsed parts never involves a
// time zone, so the result is the same on every server (unlike new Date('YYYY-MM-DD') math).
const DAY_MS = 86_400_000;
const dayNumber = (day) => {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / DAY_MS;
};

/** Whole calendar days from `from` to `to`; negative when `to` is earlier. */
export const daysBetween = (from, to) => dayNumber(to) - dayNumber(from);

export const addDays = (day, n) => new Date((dayNumber(day) + n) * DAY_MS).toISOString().slice(0, 10);

/** Same month and day `n` years later; 29 February becomes 28 February in a non-leap year. */
export function addYears(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  const target = new Date(Date.UTC(y + n, m - 1, d));
  if (target.getUTCMonth() !== m - 1) target.setUTCDate(0); // rolled into March: last day of February
  return target.toISOString().slice(0, 10);
}

/** A clock frozen at 10:00 Asia/Kuala_Lumpur (02:00 UTC) on business day `day`. */
export const fixedDayClock = (day) => ({ now: () => new Date(`${day}T02:00:00.000Z`) });

/**
 * The real clock, unless TEST_TODAY pins the business date for end-to-end tests. TEST_TODAY is
 * honoured only when NODE_ENV=test; set anywhere else it is an error, so a stray variable can
 * never freeze a real deployment's calendar.
 */
export function clockFromEnv(env = process.env) {
  const day = env.TEST_TODAY;
  if (day === undefined || day === '') return systemClock;
  if (env.NODE_ENV !== 'test') {
    throw new Error(`TEST_TODAY is only allowed when NODE_ENV=test (NODE_ENV is "${env.NODE_ENV ?? ''}")`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || addDays(day, 0) !== day) {
    throw new Error(`TEST_TODAY must be a real YYYY-MM-DD date, got "${day}"`);
  }
  return fixedDayClock(day);
}
