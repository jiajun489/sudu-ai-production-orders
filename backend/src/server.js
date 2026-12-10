import { createApp } from './app.js';
import { createDb } from './db.js';
import { createRuleBasedScorer, dailyCapacityFromEnv } from './orders/scorer.js';

const port = Number(process.env.PORT ?? 3000);
// Read once at startup: an invalid DAILY_CAPACITY stops the server here, not on the first request.
const scorer = createRuleBasedScorer({ dailyCapacity: dailyCapacityFromEnv(process.env.DAILY_CAPACITY) });
createApp({ db: createDb(), scorer }).listen(port, () => console.log(`API listening on :${port}`));
