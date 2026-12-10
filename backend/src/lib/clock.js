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
