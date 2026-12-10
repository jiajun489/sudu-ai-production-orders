import { createApp } from './app.js';
import { createDb } from './db.js';

const port = Number(process.env.PORT ?? 3000);
createApp({ db: createDb() }).listen(port, () => console.log(`API listening on :${port}`));
