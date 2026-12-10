export const STATUSES = ['PENDING', 'IN_PROGRESS', 'COMPLETED'];

// Single source of truth for the state machine. COMPLETED is terminal.
export const TRANSITIONS = Object.freeze({
  PENDING: ['IN_PROGRESS'],
  IN_PROGRESS: ['PENDING', 'COMPLETED'],
  COMPLETED: [],
});

export const canTransition = (from, to) => TRANSITIONS[from].includes(to);

/** Statuses that still need production capacity: the delivery queue. */
export const OPEN_STATUSES = ['PENDING', 'IN_PROGRESS'];
