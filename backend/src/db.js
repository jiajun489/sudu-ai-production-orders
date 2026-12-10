import { fileURLToPath } from 'node:url';
import knex from 'knex';
import pg from 'pg';

// PORTABILITY: node-postgres parses DATE (OID 1082) into a JS Date at local midnight.
// Keep it as the raw 'YYYY-MM-DD' string so due_date is a plain string on both drivers.
pg.types.setTypeParser(1082, (value) => value);

const migrations = { directory: fileURLToPath(new URL('../migrations', import.meta.url)) };

export function dbConfig(env = process.env) {
  const client = env.DB_CLIENT ?? 'sqlite';

  if (client === 'pg') {
    return {
      client: 'pg',
      connection: env.DATABASE_URL ?? 'postgres://orders:orders@localhost:54329/orders',
      migrations,
    };
  }

  if (client === 'sqlite') {
    return {
      client: 'better-sqlite3',
      connection: { filename: env.SQLITE_FILENAME ?? 'dev.sqlite3' },
      useNullAsDefault: true,
      // PORTABILITY: SQLite ignores foreign keys unless enabled on every connection.
      pool: {
        afterCreate: (conn, done) => {
          conn.pragma('foreign_keys = ON');
          done();
        },
      },
      migrations,
    };
  }

  throw new Error(`Unsupported DB_CLIENT "${client}" (expected "sqlite" or "pg")`);
}

export const createDb = (env) => knex(dbConfig(env));
