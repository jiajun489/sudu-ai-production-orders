export const systemClock = { now: () => new Date() };

const KL_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kuala_Lumpur',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Business calendar day as 'YYYY-MM-DD', independent of the server's own TZ. */
export const businessDate = (date) => KL_DATE.format(date);
