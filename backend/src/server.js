import { createApp } from './app.js';
import { createDb } from './db.js';
import { clockFromEnv, systemClock } from './lib/clock.js';
import { createRuleBasedScorer, dailyCapacityFromEnv } from './orders/scorer.js';

const port = Number(process.env.PORT ?? 3000);
// Read once at startup: an invalid DAILY_CAPACITY or a misplaced TEST_TODAY stops the server
// here, not on the first request.
const scorer = createRuleBasedScorer({ dailyCapacity: dailyCapacityFromEnv(process.env.DAILY_CAPACITY) });
const clock = clockFromEnv(process.env);
if (clock !== systemClock) console.warn(`TEST_TODAY: the clock is frozen at ${clock.now().toISOString()}`);

createApp({ db: createDb(), clock, scorer }).listen(port, () => console.log(`API listening on :${port}`));
