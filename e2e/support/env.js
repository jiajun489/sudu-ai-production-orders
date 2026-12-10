import { fileURLToPath } from 'node:url';

// One deterministic world for every E2E run. The backend's clock and the browser's clock are
// pinned to the same instant: 10:00 Asia/Kuala_Lumpur on TODAY.
export const TODAY = '2026-12-10';
export const NOW = new Date(`${TODAY}T02:00:00.000Z`);
export const DAILY_CAPACITY = 100; // small, so delivery risk is easy to trigger

// Unusual ports, so a dev server left running on 3000 / 5173 is never mistaken for the test one.
export const API_PORT = 3101;
export const WEB_PORT = 5174;

/** A fresh SQLite file per run: support/start-api.js deletes and re-migrates it. */
export const DB_FILE = fileURLToPath(new URL('../.tmp/e2e.sqlite3', import.meta.url));

export const API_ENV = {
  NODE_ENV: 'test',
  TEST_TODAY: TODAY,
  DAILY_CAPACITY: String(DAILY_CAPACITY),
  DB_CLIENT: 'sqlite',
  SQLITE_FILENAME: DB_FILE,
  PORT: String(API_PORT),
};
