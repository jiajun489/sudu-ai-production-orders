# Production orders

- [`backend/`](backend/): Express 5 + Knex API. It runs on SQLite or PostgreSQL. The test suite runs against both, locally and in CI.
- [`frontend/`](frontend/): Vue 3 + Pinia dashboard for creating orders and changing their status.

## Requirements

- Node.js 22 LTS. The version is pinned in [`.nvmrc`](.nvmrc), so `nvm use` picks it up, and CI reads the same file.
- Docker, only for the PostgreSQL runs.

## Setup

```sh
cd backend
npm ci
```

## Running the tests

SQLite (default, in-memory, no setup needed):

```sh
npm test
```

PostgreSQL:

```sh
docker compose up -d --wait          # from the repo root
DB_CLIENT=pg npm test                # from backend/
```

The tests delete every row in the target database before each test, so never point `DATABASE_URL` at a database whose data you need.

## PostgreSQL port

`docker-compose.yml` publishes the container on host port **54329**. The usual ports are often taken by a natively installed PostgreSQL: Homebrew and Postgres.app use 5432, and tools like DBngin often use 5433. Docker can usually still bind the same port, so nothing fails at startup; the native server then silently answers connections to `localhost` instead of the container, and the tests fail with `role "orders" does not exist`.

The default `DATABASE_URL`, `postgres://orders:orders@localhost:54329/orders`, matches this port.

If 54329 is also taken on your machine, pick another port and pass it to both:

```sh
PG_PORT=54330 docker compose up -d --wait
DB_CLIENT=pg DATABASE_URL=postgres://orders:orders@localhost:54330/orders npm test
```

To check what is listening on a port: `lsof -nP -iTCP:54329 -sTCP:LISTEN`.

## Frontend

```sh
cd backend && npm run migrate && npm start     # API on :3000
cd frontend && npm ci && npm run dev           # UI on :5173
```

**Layout.** The dashboard shows a table from 1024px wide and a card list below that (`@media (max-width: 1023.98px)`, so 1023px gets cards). A narrower table would hide the Actions column behind a horizontal scroll on tablets. The table also sits in a labelled scroll region, which becomes focusable only while it overflows. At 1024px and wider the table fits without scrolling, and an unbroken product name wraps inside its cell; if the table ever does outgrow the region, it scrolls there and never widens the page.

The API sends no CORS headers, so the Vite dev server proxies `/api` to it. To proxy to a different API port, set `API_URL`, e.g. `API_URL=http://localhost:4000 npm run dev`. A production deployment needs the same thing: serve `frontend/dist` and `/api` from one origin, e.g. behind a reverse proxy.

`npm test` (Vitest + jsdom) covers the store's optimistic updates and rollback, and the accessibility contract: labels, `aria-invalid`/`aria-describedby`, the live region, focus after a status change, and the priority badge, at-risk indicator and reasons disclosure.

## End-to-end tests

[`e2e/`](e2e/) drives the real API and the real UI in Chromium with Playwright. It lives at the repo root, not inside `frontend/`, because it tests both apps together, and keeps Playwright out of the frontend's dependencies and Vitest run.

One-time setup (the second command downloads Playwright's Chromium, about 150 MB):

```sh
(cd backend && npm ci) && (cd frontend && npm ci)
cd e2e && npm ci
npx playwright install chromium
```

Run:

```sh
npm run test:e2e         # headless; HTML report in e2e/playwright-report/
npm run test:e2e:ui      # Playwright's UI mode: watch, step through, inspect
```

Playwright starts its own servers, so nothing else needs to be running, and a normal `npm run dev` can keep running alongside:

- **API:** port 3101, on a brand-new SQLite file (`e2e/.tmp/e2e.sqlite3`, deleted and migrated at every run), with `DAILY_CAPACITY=100` so delivery risk is easy to trigger.
- **UI:** a Vite dev server on port 5174, proxying to that API.

**A fixed "today".** Priority and delivery depend on the date, so the run pins it in two places:

- **The API** gets `TEST_TODAY=2026-12-10`, which freezes its clock at 10:00 Asia/Kuala_Lumpur on that day. The server accepts `TEST_TODAY` only when `NODE_ENV=test` and refuses to start if it is set in any other mode.
- **The browser** is pinned to the same instant with `page.clock`, so the form's "today or later" check agrees with the API.

**Isolation.** Tests run one at a time, and each starts from an empty database, because the delivery queue spans every open order. States the UI can't create, such as an overdue order (the API rejects past due dates), are seeded through the real order service with an earlier clock. This keeps order numbers and the audit trail consistent.

**Coverage:** creating an order and the form's validation; the status flow and its confirmation dialog; priority and the keyboard-operable reasons; delivery risk updating after a Complete; a version conflict between two browsers; layout and horizontal overflow at 1280, 1024, 1023, 700 and 400 px, plus an unbroken 200-character product name (full-page screenshots in `e2e/screenshots/`); keyboard-only focus handling; and axe accessibility checks, which fail on serious or critical violations.

In CI, the `e2e` job uploads the HTML report, traces and screenshots as an artifact when it fails.

## AI Feature: Priority & Delivery Risk

**This is a rule-based mock, not machine learning.** It is a fixed formula with hand-picked weights. It is built behind the same interface a real model would use, so a trained model can replace it later.

Every order in the API response carries two computed fields; both are `null` for COMPLETED orders:

```json
"priority": { "score": 68, "level": "MEDIUM", "reasons": ["Due in 2 days", "Quantity 60 (low volume)", "Projected 1 day late"] },
"delivery": { "projectedFinishDate": "2026-12-13", "atRisk": true, "daysLate": 1 }
```

### Priority score

```
urgency = 1 if due today or overdue, 0 if due in 30+ days, linear in between
volume  = log10(quantity) / log10(1,000,000), clamped to 0–1
score   = round(100 × (0.6 × urgency + 0.4 × volume))
level   = HIGH if score ≥ 70, MEDIUM if score ≥ 40, otherwise LOW
```

- **Weights.** Urgency gets 0.6, volume 0.4: a deadline matters more than size. One consequence: an order due in 30 days or later can score at most 40 (MEDIUM), however large it is.
- **Why a log scale for volume.** Quantities run from 1 to 1,000,000. On a linear scale, every order under about 50,000 units would get a volume score near zero. On a log scale, going from 10 to 100 units counts as much as going from 10,000 to 100,000, which matches how a planner perceives "large".
- **Level overrides.** These raise the level, never the score, and the reasons say so:
  - An overdue order is always **HIGH**. Without this rule, an overdue 10-unit order would score 67 and show as MEDIUM. Instead it shows as HIGH with the reason "Overdue by 1 day: raised to HIGH".
  - An order projected to finish late (see below) is at least **MEDIUM**, not HIGH. With a long backlog, many orders become at risk at once, and HIGH would stop meaning anything.
- **Dates.** Day differences are computed on `YYYY-MM-DD` strings against today's business date in Asia/Kuala_Lumpur, so the result doesn't depend on the server's time zone.
- **Reasons.** Every open order gets a due-date reason and a quantity reason: "Large quantity (5,000)" from 1,000 units up, "Quantity 100 (low volume)" below that. Both parts of the score are always explained.
- **Configuration.** All weights and thresholds live in one config object, `RULES`, in [`backend/src/orders/priority.js`](backend/src/orders/priority.js).

### Delivery risk

The delivery projection estimates when each open order will finish at a fixed production capacity and flags orders that will miss their due date.

- **Capacity:** `DAILY_CAPACITY` units per day (environment variable, default 1000). An invalid value stops the server at startup.
- **Queue:** open orders (PENDING and IN_PROGRESS) are produced in list order: due date, then id.
- **Display:** the dashboard shows the projected finish date for every open order, with a prominent "At risk" indicator above it when the order will be late.
- **Projection:** the total quantity of all open orders up to and including this one, divided by capacity and rounded up, is the number of production days. Today counts as production day 1. If the projected finish date is after the due date, the order is `atRisk` and `daysLate` gives the gap.
- **Status filter and pagination don't affect it.** The running total always covers every open order, including those on other pages or hidden by the status filter.

Assumptions. Each one is a place where a real model would do better:

- **No partial-progress tracking.** An IN_PROGRESS order still counts its full quantity, so projections are pessimistic for orders that are partly done.
- **Fixed capacity.** Capacity is the same every calendar day: weekends included, with no holidays, downtime or per-product rates.
- **Strict queue order.** Production follows due-date order exactly, one order at a time. There is no parallel work and no re-sequencing.

### Computed on read, never stored

Both values depend on today's date and on the rest of the queue. An order nobody touches becomes more urgent every day, and completing one order moves up every order behind it. A stored score would be stale by the next morning, so they are computed on each read.

For the same reason, the API offers **no sorting or filtering by priority** (`?sort=priority` is rejected as an unknown parameter). Sorting would need the score inside SQL:

- the date maths would have to be written once per dialect: `julianday()` on SQLite, date subtraction on PostgreSQL;
- the score changes at midnight with no write, so an index on it can't be maintained.

**Scaling path.** If priority sorting becomes necessary, add a daily job (just after midnight, Asia/Kuala_Lumpur) that computes the scores and writes them to an indexed `priority_score` column. Have it also recompute an order whenever that order changes. The API would then sort on that column, with the caveat that values are up to a day old.

### Live updates

After a **Complete**, the dashboard reloads the current page, so the orders behind it show their new projections. Start and Pause leave the queue unchanged and don't reload. Changes made by *other* users are not reflected until the next reload. Live updates over WebSocket or server-sent events (SSE) are future work.

### Replacing the mock with a real model

The order service depends only on a scorer interface, defined in [`backend/src/orders/scorer.js`](backend/src/orders/scorer.js):

```
score(items, { today }) → Promise<Array<{ priority, delivery }>>
items: [{ order, unitsThrough }]   // unitsThrough = open units queued up to and including the order
```

It is async and batched, so a remote model can score a whole page in one call. `createApp({ scorer })` injects it.

The service already calls the scorer outside database transactions, so a slow model never holds a lock. A trained model would plug in there without changes to the service, the routes or the frontend:

- **Training data:** historical lead times and actual production rates per product, taken from the `order_status_events` audit trail (time from PENDING to IN_PROGRESS to COMPLETED).
- **Predictions:** a finish-date distribution, so `atRisk` becomes a probability, not a yes/no.
- **Rankings:** priority would be learned from which orders planners actually expedited.

### Portability notes

Both new portability points are marked `PORTABILITY:` in [`backend/src/orders/order.repository.js`](backend/src/orders/order.repository.js), next to the existing ones:

- **Window function.** `SUM(quantity) OVER (ORDER BY due_date, id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)` is standard SQL: SQLite ≥ 3.25 (the bundled `better-sqlite3` ships 3.49) and PostgreSQL ≥ 8.4.
  - The frame is spelled out: the default `RANGE` frame would also add rows that tie on the sort key.
  - It runs in a CTE over all open orders, which is LEFT JOINed onto the page.
- **bigint sum.** On PostgreSQL, `SUM()` of an integer column is `bigint`, which node-postgres returns as a string; SQLite returns a number. The repository converts it with `Number()`, the same as `COUNT(*)`.
