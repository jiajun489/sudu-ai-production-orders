import { createDb } from '../src/db.js';

export const DB_CLIENT = process.env.DB_CLIENT ?? 'sqlite';
export const isPg = DB_CLIENT === 'pg';

// 02:00 UTC = 10:00 in Kuala Lumpur, same calendar day.
export const fixedClock = { now: () => new Date('2026-12-10T02:00:00.000Z') };

export const createTestDb = () => createDb({ ...process.env, SQLITE_FILENAME: ':memory:' });

export async function resetDb(db) {
  await db.migrate.latest();
  await db('order_status_events').del();
  await db('production_orders').del();
  await db('order_no_counters').del();
}
