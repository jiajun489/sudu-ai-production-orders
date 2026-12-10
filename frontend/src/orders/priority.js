export const PRIORITY_LABELS = {
  HIGH: 'High',
  MEDIUM: 'Medium',
  LOW: 'Low',
};

// Shape cue alongside the text label, so priority never depends on color. Decorative: aria-hidden.
export const PRIORITY_ICONS = {
  HIGH: '▲',
  MEDIUM: '◆',
  LOW: '▽',
};

export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
