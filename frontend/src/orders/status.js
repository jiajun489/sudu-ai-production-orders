export const STATUSES = ['PENDING', 'IN_PROGRESS', 'COMPLETED'];

export const STATUS_LABELS = {
  PENDING: 'Pending',
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
};

// Shape cue alongside the text label, so status never depends on color. Decorative: aria-hidden.
export const STATUS_ICONS = {
  PENDING: '○',
  IN_PROGRESS: '◐',
  COMPLETED: '●',
};

// Button wording, keyed by target status. Which buttons appear comes only from each order's
// `allowedTransitions` (the API owns the state machine); this map never decides that.
export const STATUS_ACTIONS = {
  IN_PROGRESS: 'Start',
  PENDING: 'Pause',
  COMPLETED: 'Complete',
};

/** Fallback keeps an unknown future target usable instead of rendering a blank button. */
export const actionLabel = (target) => STATUS_ACTIONS[target] ?? `Move to ${STATUS_LABELS[target] ?? target}`;

/** Targets that ask for confirmation first. COMPLETED cannot be undone. */
export const CONFIRM_TARGETS = ['COMPLETED'];

const KL_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kuala_Lumpur',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * The backend's business calendar day (Asia/Kuala_Lumpur) as 'YYYY-MM-DD', for the form's `min`
 * and the past-date check. This is the only Date in the app; due dates are never parsed, only
 * compared and shown as 'YYYY-MM-DD' strings.
 */
export const businessToday = (now = new Date()) => KL_DATE.format(now);
