// Starts the real API for E2E on a brand-new SQLite file. Run by Playwright's webServer.
import { mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';

const file = process.env.SQLITE_FILENAME;
mkdirSync(dirname(file), { recursive: true });
for (const suffix of ['', '-journal', '-wal', '-shm']) rmSync(file + suffix, { force: true });

const { createDb } = await import('../../backend/src/db.js');
const db = createDb();
await db.migrate.latest();
await db.destroy();

await import('../../backend/src/server.js');
