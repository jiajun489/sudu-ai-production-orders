import { describe, expect, it } from 'vitest';
import { dbConfig } from '../src/db.js';

describe('dbConfig', () => {
  it.each([undefined, 'production', 'staging'])('refuses DB_CLIENT=pg without DATABASE_URL when NODE_ENV is %j', (NODE_ENV) => {
    expect(() => dbConfig({ DB_CLIENT: 'pg', NODE_ENV })).toThrow(/DATABASE_URL is required/);
  });

  it.each(['test', 'development'])('falls back to the docker-compose URL when NODE_ENV=%s', (NODE_ENV) => {
    expect(dbConfig({ DB_CLIENT: 'pg', NODE_ENV }).connection).toBe('postgres://orders:orders@localhost:54329/orders');
  });

  it('uses DATABASE_URL whenever it is set', () => {
    const url = 'postgres://u:p@db.internal:5432/orders';
    expect(dbConfig({ DB_CLIENT: 'pg', NODE_ENV: 'production', DATABASE_URL: url }).connection).toBe(url);
  });

  it('needs no DATABASE_URL for SQLite', () => {
    expect(dbConfig({ NODE_ENV: 'production' }).client).toBe('better-sqlite3');
  });
});
