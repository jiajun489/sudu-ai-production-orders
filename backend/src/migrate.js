import { createDb } from './db.js';

const db = createDb();
const [, applied] = await db.migrate.latest();
console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Already up to date');
await db.destroy();
