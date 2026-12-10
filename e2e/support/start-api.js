// Starts the real API for E2E on a brand-new SQLite file. Run by Playwright's webServer.
import { mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { DB_FILE } from './env.js';

// Only ever delete the E2E database defined in env.js, never a path taken from the environment.
// The server is then pointed at the same file, whatever SQLITE_FILENAME was inherited.
process.env.SQLITE_FILENAME = DB_FILE;
mkdirSync(dirname(DB_FILE), { recursive: true });
for (const suffix of ['', '-journal', '-wal', '-shm']) rmSync(DB_FILE + suffix, { force: true });

const { createDb } = await import('../../backend/src/db.js');
const db = createDb();
await db.migrate.latest();
await db.destroy();

await import('../../backend/src/server.js');
