# Production Order Dashboard

A dashboard for manufacturing managers to view, create and update production orders: a Vue 3 + Pinia frontend, an Express 5 + Knex REST API, and SQLite (default) or PostgreSQL storage.

- [`backend/`](backend/): Express 5 + Knex API. It runs on SQLite or PostgreSQL. The test suite runs against both, locally and in CI.
- [`frontend/`](frontend/): Vue 3 + Pinia dashboard for creating orders and changing their status.
- [`e2e/`](e2e/): Playwright end-to-end tests that drive both together.

## Deliverables checklist

| Deliverable | Where |
|---|---|
| Frontend source | [`frontend/src/`](frontend/src/) |
| Backend source | [`backend/src/`](backend/src/) |
| Database schema | [`backend/migrations/20261210000000_init.js`](backend/migrations/20261210000000_init.js), described in [Database schema](#database-schema) |
| Seed data | None: the dashboard starts empty. See [Database schema](#database-schema) for sample requests |
| Unit tests | [`backend/test/`](backend/test/), [`frontend/test/`](frontend/test/), plus E2E in [`e2e/tests/`](e2e/tests/) |
| Testing strategy | [Testing strategy](#testing-strategy) |
| Setup instructions | [Quick start](#quick-start) |
| Technical choices | [Technical choices](#technical-choices) |
| Architecture overview | [Architecture](#architecture) |
| Scalability, microservices, improvements | [Scalability and future architecture](#scalability-and-future-architecture) |
| Assumptions | [Assumptions](#assumptions) |
| Paragraph for non-technical stakeholders | [How this supports automating routine operations](#how-this-supports-automating-routine-operations) |
| Optional: AI-driven priority score | [AI Feature: Priority & Delivery Risk](#ai-feature-priority--delivery-risk) |
| Optional: JWT authentication | Not implemented; see [Not implemented](#not-implemented) |
| Optional: live demo | Not deployed; see [Not implemented](#not-implemented) |
| AI Usage Log | [AI Usage Log](#ai-usage-log) |

## Quick start

**Requirements**

- Node.js 22 LTS. The version is pinned in [`.nvmrc`](.nvmrc), so `nvm use` picks it up, and CI reads the same file. Without nvm, install Node 22 (22.12 or later; Node 24 is not supported by `better-sqlite3` 11).
- Docker, only for the PostgreSQL test runs. The app itself runs on SQLite with no setup.

**Install and run.** From the repo root:

```sh
nvm use
(cd backend && npm ci && npm run migrate)     # creates backend/dev.sqlite3
(cd frontend && npm ci)
```

Then start the two servers, each in its own terminal, from the repo root:

```sh
cd backend && npm start          # terminal 1: API on http://localhost:3000
cd frontend && npm run dev       # terminal 2: UI on http://localhost:5173
```

Open **http://localhost:5173**. The database starts empty; create an order with the form.

**Configuration** (environment variables, all optional):

| Variable | Default | Used by | Purpose |
|---|---|---|---|
| `PORT` | `3000` | API | Port the API listens on |
| `DB_CLIENT` | `sqlite` | API | `sqlite` or `pg` |
| `SQLITE_FILENAME` | `dev.sqlite3` | API | SQLite file, relative to `backend/` |
| `DATABASE_URL` | `postgres://orders:orders@localhost:54329/orders` | API | PostgreSQL connection. Required when `DB_CLIENT=pg` unless `NODE_ENV` is `test` or `development` |
| `DAILY_CAPACITY` | `1000` | API | Units produced per day, for the delivery-risk projection. An invalid value stops startup |
| `TEST_TODAY` | unset | API | Freezes "today" for E2E runs. Accepted only when `NODE_ENV=test`; startup fails otherwise |
| `API_URL` | `http://localhost:3000` | Vite dev server | Where `/api` is proxied |
| `PG_PORT` | `54329` | docker-compose | Host port for the PostgreSQL container |

To run the API on PostgreSQL instead of SQLite:

```sh
docker compose up -d --wait                                            # from the repo root
cd backend && DB_CLIENT=pg NODE_ENV=development npm run migrate
DB_CLIENT=pg NODE_ENV=development npm start
```

## How this supports automating routine operations

*Written for non-technical stakeholders.*

Today, a production manager typically tracks orders in spreadsheets, emails and phone calls: checking which orders are due, working out which ones will be late, and deciding what to start next. This dashboard puts every production order in one place with a clear status, and it does the routine thinking automatically. Each order gets a priority based on how soon it is due and how big it is, with a plain-language reason ("Due in 2 days", "Large quantity (5,000)"), and the system projects when each order will actually finish given the factory's daily capacity, flagging the ones that will miss their due date before it happens. A manager no longer has to sort and calculate by hand: they open one screen, see what is at risk and why, and act. Every status change is recorded with a timestamp, which builds the history a future, smarter model can learn from. That is the path toward SuDu AI's goal of automating 80% of routine operations: first remove the manual tracking and calculation, then let the system recommend, and eventually take, the routine decisions, while people focus on the exceptions.

## Architecture

```
 Browser (Vue 3 + Pinia)
   │  OrderDashboard ─ OrderForm, OrderTable, StatusButton, PriorityCell
   │  stores/orders.js: fetch, create, optimistic status update + rollback
   │  api/orders.js: fetch() wrapper, maps { error: { code, message, details } }
   │
   │  HTTP/JSON  /api/orders   (same origin: Vite proxy in dev, reverse proxy in prod)
   ▼
 Express 5 API (backend/src)
   │  app.js            express.json → requireJsonBody → router → 404 → errorHandler
   │  http/validate.js  zod schemas (.strict) → req.valid; 400 with field paths
   │  orders/order.router.js      HTTP only: status codes, no business rules
   │  orders/order.service.js     business rules: transitions, same-status rule,
   │                              optimistic locking, order numbers, due-date window
   │      └─ scorer.js (interface) → priority.js + delivery.js (rule-based mock)
   │  orders/order.repository.js  all SQL (Knex), takes the knex instance as a parameter
   │  errors.js + http/error-handler.js   domain errors → 400 / 404 / 409 / 413 / 415 / 500
   ▼
 SQLite (default, file)  or  PostgreSQL 16 (docker-compose, CI)
   production_orders · order_status_events · order_no_counters
```

- **Layers.** Router → service → repository. The service has no Express dependency and throws domain errors; one error middleware maps them to HTTP. Routes and controllers are merged into one layer, because with three endpoints a separate controller layer would only pass calls through.
- **Dependency injection.** `createApp({ db, clock, scorer })` receives the database, the clock and the scorer. Tests swap in an in-memory database, a frozen clock and a different capacity without touching environment variables.
- **One source of truth for status rules.** The transition table lives in [`backend/src/orders/status.js`](backend/src/orders/status.js). Each order in an API response carries `allowedTransitions`, and the frontend renders buttons only from that list; it has no copy of the rules.
- **Request flow for a status change.** The UI updates the row optimistically, then sends `PATCH /api/orders/:id { status, version }`. The service runs one conditional `UPDATE ... WHERE id = ? AND version = ?`. If no row changes, it re-reads: the order already in the target status → 200; gone → 404; otherwise → 409 `VERSION_CONFLICT`. On a 409 the store rolls back and reloads the list.

## Technical choices

| Choice | Why |
|---|---|
| **Vue 3, Composition API, `<script setup>`** | Preferred by the brief. Composition API keeps each component's logic in one place and is easy to test. |
| **Pinia** (not Vuex) | The officially recommended store for Vue 3; less boilerplate than Vuex and plain functions that are easy to test. |
| **Plain CSS, no UI library** | Small surface. Full control over the accessibility details (focus order, live regions, the confirmation dialog) instead of working around a library's defaults. |
| **Express 5** | Recommended by the brief. Version 5 forwards errors from async handlers to the error middleware without a wrapper. |
| **Knex** (query builder, not an ORM) | Migrations and one query API for both SQLite and PostgreSQL, while the SQL stays visible. The two queries that matter (the conditional update and the delivery window function) are easier to reason about as SQL than through an ORM. |
| **SQLite by default, PostgreSQL supported** | SQLite is the default and needs no setup. PostgreSQL is supported and the suite runs against both in CI, because SQLite's single writer can't exercise the concurrency guarantees. Free hosting tiers such as Render use ephemeral disks, so a deployed instance would need PostgreSQL anyway. |
| **zod** | Request validation with `.strict()` (unknown fields are rejected, so a typo can't silently do nothing) and field paths in error `details`, which the form maps onto its fields. |
| **Vitest** (not Jest) | The project uses native ES modules; Jest still needs an experimental flag for them. Vitest's `describe` / `it.each` / `expect` API is the same as Jest's, and it runs both the backend and the Vue tests. |
| **Supertest** | Tests the real Express app over HTTP without opening a port. |
| **Playwright + axe-core** | End-to-end tests in a real browser, including keyboard-only flows, layout at several widths and automated accessibility checks. |
| **Node 22 LTS** | Current LTS; `better-sqlite3` ships prebuilt binaries for it. |
| **`due_date` as a `YYYY-MM-DD` string end to end** | `new Date('2026-12-10')` parses as UTC midnight and shows as the previous day in time zones behind UTC. A plain date string never shifts. |
| **Optimistic locking with a `version` column** | Two managers can't silently overwrite each other. Today only status is editable and the transition rules already block most stale updates; `version` is cheap and becomes essential once quantity or due date are editable. |

## Database schema

Defined in one migration, [`backend/migrations/20261210000000_init.js`](backend/migrations/20261210000000_init.js). `npm run migrate` applies it.

**`production_orders`**

| Column | SQLite | PostgreSQL | Constraints |
|---|---|---|---|
| `id` | integer | integer | primary key, auto-increment |
| `order_no` | varchar(20) | varchar(20) | unique, not null; format `PO-YYYYMMDD-NNNN` |
| `product_name` | varchar(200) | varchar(200) | not null |
| `quantity` | integer | integer | not null, `CHECK > 0` |
| `status` | varchar(20) | varchar(20) | not null, `CHECK IN ('PENDING','IN_PROGRESS','COMPLETED')` |
| `due_date` | text | date | not null; SQLite adds `CHECK (date(due_date) IS due_date)` |
| `version` | integer | integer | not null, default 1, `CHECK > 0` |
| `created_at`, `updated_at` | text | timestamptz | not null; written by the app as ISO-8601 UTC |

Indexes: `(due_date, id)` for the default list order, and `(status, due_date, id)` for the status filter.

**`order_status_events`**: an audit trail, written in the same transaction as every status change (and on creation, with `from_status` NULL). Columns: `id`, `order_id` (foreign key), `from_status`, `to_status`, `created_at`. Index `(order_id, created_at)`.

**`order_no_counters`**: one row per business day (`day` primary key, `last_no`). Creating an order increments the day's row inside the create transaction, so concurrent creates can't get the same order number. A test creates orders concurrently on PostgreSQL and checks every number is unique.

The column types differ on purpose: PostgreSQL gets real `DATE` and `TIMESTAMPTZ` types; SQLite has none. zod is the source of truth for validity, and the database constraints are defence in depth. Every place where the two databases needed special handling is marked `PORTABILITY:` in the code.

**Seed data.** There is no seed script; the dashboard starts empty. To add sample orders with the API running:

```sh
curl -s -X POST localhost:3000/api/orders -H 'Content-Type: application/json' \
  -d '{"productName":"Steel bracket","quantity":5000,"dueDate":"2026-12-20"}'
```

(`dueDate` must be today or later in Asia/Kuala_Lumpur time, and at most 5 years ahead.)

## API

All responses are JSON. Errors always have the shape `{ "error": { "code", "message", "details" } }`, where `details` is a list of `{ path, message }` for validation errors.

| Method and path | Body / query | Success | Errors |
|---|---|---|---|
| `GET /api/orders` | `?status=PENDING\|IN_PROGRESS\|COMPLETED&page=1&limit=20` (limit ≤ 100, page ≤ 10,000) | 200 `{ data: [order], meta: { page, limit, total } }`, ordered by due date, then id | 400 |
| `POST /api/orders` | `{ productName, quantity, dueDate }` | 201 `order` | 400, 413, 415 |
| `PATCH /api/orders/:id` | `{ status, version }` | 200 `order` | 400, 404, 409 `INVALID_TRANSITION` / `VERSION_CONFLICT`, 413, 415 |

Each `order` has `id`, `orderNo`, `productName`, `quantity`, `status`, `dueDate`, `version`, `createdAt`, `updatedAt`, `allowedTransitions`, `priority` and `delivery` (see [AI Feature](#ai-feature-priority--delivery-risk)).

Status rules: `PENDING ⇄ IN_PROGRESS → COMPLETED`. `COMPLETED` is final. A PATCH to the status the order already has returns 200 without checking `version`, so a retried request after a lost response succeeds instead of failing with 409.

## Testing strategy

The aim is to test behaviour through real boundaries, not implementation details, and to put each kind of check at the cheapest level that can catch it.

| Level | Tool | What it covers | Why at this level |
|---|---|---|---|
| **Service tests** ([`order.service.test.js`](backend/test/order.service.test.js), [`priority.test.js`](backend/test/priority.test.js), [`clock.test.js`](backend/test/clock.test.js)) | Vitest | Order creation and numbering, quantity and due-date validation, every status transition in one hand-written table, stale `version`, priority boundaries and level overrides, delivery projection | Business rules live in the service. Tests run against a real in-memory SQLite database with the real migrations, not mocked repositories, so the actual SQL (including the conditional update) is tested. |
| **API tests** ([`orders.api.test.js`](backend/test/orders.api.test.js), [`db.test.js`](backend/test/db.test.js)) | Vitest + Supertest | Status codes and the exact error body for all three endpoints, the response shape, body-parser errors (413, 415), configuration checks | Proves the HTTP contract the frontend depends on. |
| **Both databases** | CI matrix | The whole backend suite runs on SQLite and PostgreSQL | Two race tests run only on PostgreSQL, because SQLite's single connection can't produce a race. They wait until PostgreSQL shows the request blocked on the row lock, so they prove the conflict path really ran. |
| **Frontend unit tests** ([`frontend/test/`](frontend/test/)) | Vitest + Vue Test Utils + jsdom | The store's optimistic update and rollback, pagination edge cases, and the accessibility contract: labels, `aria-invalid` / `aria-describedby`, the live region, focus after a status change, the confirmation dialog, the priority badge and reasons disclosure | Fast checks of logic and markup that don't need a browser. |
| **End-to-end** ([`e2e/tests/`](e2e/tests/)) | Playwright + axe-core | Full user flows in Chromium against the real API: create, status flow, priority, delivery risk, a version conflict between two browsers, layout at 1280 / 1024 / 1023 / 700 / 400 px, keyboard-only use, accessibility scans | What jsdom can't check: real layout, real focus, `<dialog>`, and both apps working together. |

**Results at commit `253f0f9`:** backend 146 passed and 2 PostgreSQL-only skipped on SQLite, 148 passed on PostgreSQL; frontend 53 passed and the build succeeds; E2E 19 passed in each of 3 consecutive runs.

**Deliberate checks that tests can fail.** For the race tests and the error mapping, the code was broken on purpose (the same-status re-read removed; `VersionConflictError` detached from `ConflictError`) to confirm the tests fail, then restored.

**Not covered:** load testing, and browsers other than Chromium.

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

## Scalability and future architecture

### What is in place for thousands of orders

- **Bounded reads.** The list is always paginated: `limit` is capped at 100 and `page` at 10,000. There is no "fetch everything" endpoint.
- **Indexes that match the queries.** `(due_date, id)` serves the default sort and `(status, due_date, id)` the status filter, so a page is read in index order instead of sorting the table.
- **Stateless API.** No session or in-memory state lives in the API process, so several instances can run behind a load balancer against one PostgreSQL database.
- **Correct under concurrency.** Status changes are a single conditional `UPDATE`, and order numbers come from a locked counter row. Both are tested under real concurrency on PostgreSQL, which is what multiple API instances would produce.
- **The known cost.** The delivery projection sums the quantity of *all* open orders on every read (one window-function query). That is fine for thousands of open orders. For tens of thousands, the plan is the daily materialisation job described in [Computed on read, never stored](#computed-on-read-never-stored).

### Next improvements, in order

1. **Keyset pagination** (`WHERE (due_date, id) > (?, ?)`) instead of `OFFSET`, so deep pages cost the same as the first one. This is also why `page` is capped.
2. **Connection pooling and read replicas.** PgBouncer in front of PostgreSQL; `GET /api/orders` can read from a replica, since a list that is a second old is acceptable.
3. **Caching.** Cache list pages for a short time, keyed by query and invalidated on any write. Priority changes at midnight with no write, so cached entries must also expire at midnight Asia/Kuala_Lumpur.
4. **Load balancing.** Run several API instances behind a load balancer or a managed platform; serve the built frontend from a CDN on the same origin as `/api`.
5. **Operations.** Structured request logs with a request id, metrics (latency, 409 rate), health and readiness endpoints, rate limiting, and an `Idempotency-Key` header for `POST` so a retried create doesn't make a duplicate order.
6. **Authentication and roles.** See [Not implemented](#not-implemented).

### Extending to microservices

Splitting this into services today would add network calls and deployment work with no benefit at this size, so it is built as a modular monolith with boundaries that can be cut later:

- **Order service.** Everything in [`backend/src/orders/`](backend/src/orders/) plus its three tables becomes its own service and owns its own database. No other service writes to those tables.
- **Events instead of shared tables.** `order_status_events` is already written in the same transaction as each status change, so it can serve as a transactional outbox: a relay publishes `OrderCreated` and `OrderStatusChanged` to a message broker (Kafka, RabbitMQ or a cloud queue) without the risk of a change being saved but its event lost.
- **Scheduling / scoring service.** The scorer interface ([`scorer.js`](backend/src/orders/scorer.js)) is already async and batched, so the rule-based scorer can be replaced by a remote model service without changing the order service.
- **Other consumers.** Inventory (reserve materials when an order starts), notifications (alert a manager when an order becomes at risk) and reporting all subscribe to order events instead of querying the order database.
- **API gateway.** Handles authentication, routing and rate limiting in one place; the frontend talks only to the gateway.

## Assumptions

- **"Order ID" is shown as the order number** (`PO-YYYYMMDD-NNNN`), which is meaningful to people. The internal integer `id` is used only in URLs.
- **Three statuses only.** No CANCELLED or ON_HOLD; the brief's examples list three. Adding one is a row in the transition table plus a migration for the CHECK constraint.
- **COMPLETED is final**, and PENDING → COMPLETED is not allowed (an order must be started first). Because Complete can't be undone, the UI asks for confirmation.
- **One business time zone: Asia/Kuala_Lumpur.** "Today" for the due-date check, the date in the order number, and the priority calculation all use it, regardless of the server's time zone.
- **Due date** must be between today and 5 years ahead. **Quantity** is a whole number from 1 to 1,000,000. **Product name** is 1–200 characters after trimming.
- **Order numbers restart at 0001 each calendar day**, weekends included.
- **One factory with one fixed daily capacity** for the delivery projection (more assumptions are listed in [Delivery risk](#delivery-risk)).
- **A trusted internal network.** There is no login; see below.
- **Changes made by other users appear on the next reload**, not live.

## Not implemented

- **Authentication (optional in the brief).** Not built. The plan: JWT access tokens issued by the company's identity provider, verified in an Express middleware before the order router, with a role check so that only planners can complete orders. The user id would then be recorded in `order_status_events`.
- **Deployment / live demo (optional in the brief).** Not deployed. A deployment would need hosted PostgreSQL (free tiers use ephemeral disks, which would wipe a SQLite file) and one origin for the UI and `/api`, because the API sends no CORS headers.
- **Live updates** over WebSocket or server-sent events.

## AI Usage Log

**Tool:** Claude Code (Anthropic's coding agent) in the VS Code extension, model `claude-opus-5-5`. No other AI tools were used for the code.

**How I used it.** I wrote the design and the specifications; the AI wrote nearly all of the code, tests and the first drafts of the documentation, and ran the test suites. My standing practice was to ask it to point out conflicts with existing decisions *before* writing anything, and to decide those conflicts myself. Each entry below lists my exact prompts, an excerpt of the AI's response, and what I did with it.

**About the responses.** Each AI turn also edited files and ran commands; that output is the code itself, in the commit history. The quotes below are verbatim excerpts from the AI's summary message at the end of each turn. The complete session transcripts are available on request.

**Not listed:** two housekeeping prompts about moving the AI sessions after I renamed the project folder; they didn't touch the project.

### 1. Design review before any code

<details>
<summary>Prompt</summary>

````text
I'm building a Production Order Dashboard as a take-home assignment
(requirements pasted below). I've already made these design decisions:

- Stack: Vue 3 + Pinia + Vite, Express.js, SQLite via Knex (swappable to PostgreSQL)
- Backend layering: routes → controllers → services → repositories;
  the service layer has no Express dependency
- Status state machine: PENDING ⇄ IN_PROGRESS → COMPLETED (terminal),
  enforced in the service layer
- PATCH /api/orders/:id takes the target status (idempotent), not a "toggle" action
- Offset pagination on GET /api/orders
- Optimistic locking via a `version` column

Please review these decisions as a senior engineer. For each one, point out
risks, edge cases I may have missed, or better alternatives with trade-offs.
Do not write code yet.

[The full assignment brief was pasted here: the same text as the task description.]
````

</details>

**AI response (excerpt):**

> Two of your decisions conflict: a PATCH that's safe to retry and a strict `version` check can't both hold unless you decide what happens when a request arrives with a stale version but the order already has the status it asks for. That gap matters more than anything else below, so I'll start with it.
>
> ---
>
> ## 6 & 4 together: optimistic locking vs idempotent PATCH
>
> **The conflict (certain):** The client sends `{status: IN_PROGRESS, version: 3}`. The server applies it and bumps to v4, but the response is lost. The client retries with v3 and gets a 409. So the PATCH isn't actually idempotent.
>
> **Fix:** If the current status already equals the target, return 200 with the current resource and don't check the version. Check the version only when the request would actually change something. Write this down as an explicit rule and test it.
>
> …
>
> **The race to avoid (certain):** If the service does `SELECT`, then checks, then `UPDATE WHERE id = ?`, two requests can both pass the check before either writes. The check and the write need to be one statement: `UPDATE … WHERE id = ? AND version = ?`. If it changes 0 rows, re-read the order and return 404 if it's gone or 409 if it exists. SQLite handles one write at a time, so you'll rarely see this race locally (Likely). PostgreSQL will expose it.

**How I used it:** The stack, layering, state machine and locking design were mine; I asked the AI to attack them before writing code. I adopted eight of its points (listed in the next prompt): the same-status rule, the atomic conditional update, dates as plain strings, strict body validation, a transition table exposed as `allowedTransitions`, pagination limits, the status-event table, and merging routes with controllers. I decided the open questions myself: COMPLETED stays final with a confirmation in the UI, no PENDING → COMPLETED, no CANCELLED/ON_HOLD, tests on both databases, deployment deferred.

### 2. Final design decisions and backend specification

<details>
<summary>Prompt</summary>

````text
Thanks, this is a useful review. Here are my final decisions:

Adopted:
1. Same-status rule: if the current status already equals the target,
   return 200 with the current resource and skip the version check.
2. Atomic conditional update: UPDATE ... WHERE id = ? AND version = ?.
   If 0 rows change, re-read the order: return 404 if it's gone,
   409 VERSION_CONFLICT if it exists.
3. due_date is stored and passed as a plain YYYY-MM-DD string end to end.
   "Not in the past" is checked against the server's date in Asia/Kuala_Lumpur.
4. Strict body validation with zod .strict(); unknown fields return 400.
5. Transitions are a data table; each order in API responses includes
   `allowedTransitions`.
6. Pagination: ORDER BY due_date, id; limit capped at 100; status filter.
7. An `order_status_events` table, written in the same transaction as
   every status change.
8. Routes and controllers merged into one layer:
   router/controller → service → repository.

Decided:
- COMPLETED stays terminal. The UI will ask for confirmation before Complete.
- PENDING → COMPLETED is not allowed.
- No CANCELLED / ON_HOLD for now; listed under Assumptions.
- Database: SQLite for local dev, PostgreSQL via docker-compose. The test
  suite must run against both, selected by an env var (DB_CLIENT=sqlite|pg),
  and a GitHub Actions workflow runs both as a matrix.
- Deployment is a stretch goal, done only if time allows; if it happens,
  it will use hosted PostgreSQL. Do not design anything around it now.
- Out of scope (documented only): Idempotency-Key, keyset pagination,
  TypeScript shared schema.

Before writing code: if any of these decisions still conflict with each
other, tell me first. Otherwise, generate the backend:
- Express.js, Node 20, ES modules, Knex
- migrations for production_orders and order_status_events, with CHECK
  constraints and indexes, that behave the same on SQLite and PostgreSQL
- the code must be portable across both databases: no dialect-specific SQL,
  and no reliance on .returning() behavior that differs between them.
  Point out every place where portability needed special handling.
- the service layer throws domain errors; one error middleware maps them
  to 400/404/409 with { error: { code, message, details } }
- repositories take the knex instance as a parameter
- order_no format: PO-YYYYMMDD-NNNN
- docker-compose.yml for PostgreSQL, and .github/workflows/test.yml
  with a sqlite/pg matrix

Output the file tree first, then each file. Keep it minimal.
````

</details>

**AI response (excerpt):**

> I haven't written the code yet, because three of your decisions still conflict. Each one changes the code, so you need to pick an option for each before I generate anything.
>
> **1. The same-status rule and the 0-rows re-read give different answers for simultaneous identical clicks (certain).**
> Two managers both click Start on PENDING v3. A's update wins and the order becomes IN_PROGRESS v4. B's update changes 0 rows, so rule 2 re-reads the order, finds it exists, and returns `409 VERSION_CONFLICT`. But rule 1 says that when the current status already equals the target, you return 200. B passed rule 1 only because their first read happened before A's write. This is the same case as a retry after a lost response, just with two users.
> - **Recommended:** In the re-read after 0 rows, check for "status equals target" first and return 200 if so. Return 404 if the order is gone, and 409 otherwise.
> - **Alternative:** Keep the 409. B's UI then shows "someone else updated this order" for a change they asked for and got.
>
> **2. Storing `due_date` as a plain string doesn't fit a PostgreSQL `DATE` column with identical CHECK behaviour (certain).**
> node-postgres turns `DATE` columns into JavaScript `Date` objects at local midnight, which breaks the string-end-to-end rule. And SQLite has no date type, so a CHECK constraint can't validate dates the same way on both databases.
> - **Recommended:** Use `varchar(10)` on both, with `CHECK (due_date LIKE '____-__-__')`. Zod checks that it's a real calendar date. Both databases then behave the same, and sorting the strings sorts the dates correctly. The cost is that PostgreSQL itself won't reject `2026-02-30`; only the app layer will.

**How I used it:** The AI found three conflicts between my decisions instead of guessing. I accepted recommendations 1 and 3 (next entry). I **rejected recommendation 2**, a `varchar(10)` column with a `LIKE` check: `LIKE '____-__-__'` accepts `abcd-ef-gh`, and a varchar date column on PostgreSQL is a schema smell. I chose a real `DATE` column on PostgreSQL with a type parser instead, and relaxed my own "behave the same on both databases" requirement to make that possible.

### 3. Resolving the conflicts; backend generated

<details>
<summary>Prompt</summary>

````text
1. Accept your recommentation. In the 0-rows re-read, check "status equals target" first and return 200; then 404 if gone; otherwise 409.

2. Use the alternative instead: a real DATE column on PostgreSQL, with pg.types.setTypeParser(1082, v => v) so it comes back as a string; TEXT on SQLite. I'm relaxing my earlier "behave the same" requirement: zod is the source of truth for validity, and DB constraints are defense in depth, so PostgreSQL being stricter is acceptable. Rejecting varchar(10) because LIKE '____-__-__' accepts "abcd-ef-gh", so it's a weak constraint, and a varchar date column on PostgreSQL is a schema smell.

3. Accept the order_no_counters table. Include a test that creates orders concurrently and asserts that every order_no is unique.

Defaults: all accepted, with one addition. State the column type for created_at/updated_at on each database, and make sure API responses return the identical timestamp format on both (node-postgres returns timestamptz as Date objects too). Add a test that asserts the response shape, and run it against both databases.
````

</details>

**AI response (excerpt):**

> All tests pass on both databases: **23/23 on PostgreSQL 16** and **21/21 on SQLite**, where the 2 PostgreSQL-only race tests are skipped (certain).
>
> …
>
> | 4 | [migration:28](backend/migrations/20261210000000_init.js#L28) | No date validation on SQLite | SQLite-only `CHECK (date(due_date) IS due_date)`. `IS` matters: with `=`, garbage makes `date()` return NULL and the CHECK passes. This is the only dialect-specific SQL, and it's in the migration, not app code. |
>
> …
>
> **The race tests now prove the 0-rows path ran.** My first version slept 300ms and would also have passed through the earlier same-status or version checks. They now wait until PostgreSQL shows the service blocked on the row lock before the competing transaction commits. I then deleted the "status equals target" line from the re-read and confirmed the race test fails, then restored it (certain).

**How I used it:** I added two requirements of my own: a concurrency test for unique order numbers, and identical timestamp formats on both databases with a test for it. The generated backend became commit `1d82477` after I reviewed the portability table. The `PORTABILITY:` comments in the code come from this step.

### 4. An outdated prompt sent to a second session (my mistake)

<details>
<summary>Prompt 1</summary>

````text
Generate the backend for this design. Requirements:

- Express.js, Node 20, ES modules
- Knex with SQLite; include a migration for `production_orders`
  (id, order_no, product_name, quantity, status, due_date, version,
  created_at, updated_at) with CHECK constraints and indexes on
  (status, due_date) and (created_at)
- zod validation middleware: quantity must be a positive integer;
  due_date must be a valid ISO date, today or later
- orderService throws domain errors (ValidationError, NotFoundError,
  InvalidTransitionError, VersionConflictError); a central error-handler
  middleware maps them to 400/404/409 with the format
  { error: { code, message, details } }
- order_no format: PO-YYYYMMDD-NNNN

Output the file tree first, then each file. Keep it minimal and avoid
over-engineering.
````

</details>

<details>
<summary>Prompt 2</summary>

````text
Context: that request was an outdated prompt I sent by mistake. The backend
you found was generated in our previous round, and the decisions from that
round take priority.

- Remove the created_at index migration entirely. It hasn't been applied
  anywhere, and nothing queries by created_at.
- Keep the due-date check in the service with the injectable clock. Agreed.
- Keep Postgres, order_status_events, and order_no_counters. These were
  deliberate decisions.
- Keep the error-class split and the validate middleware.

I'll install Node 20 now. Once it's on PATH, run npm ci and npm test
against SQLite, then start docker-compose PostgreSQL and run the full suite
with DB_CLIENT=pg. Fix any failures and tell me what failed and why. Pay
special attention to the concurrent order_no test on PostgreSQL, because
that's the only place it's really exercised.
````

</details>

**AI response (excerpt):**

> I didn't generate a new backend. One already exists in `backend/` for this exact spec, and rewriting it would have replaced tested code with a weaker copy (certain).
>
> …
>
> **The `created_at` index isn't used yet.** Nothing queries or sorts by `created_at`; the list sorts by `(due_date, id)`, which has its own index (certain). I added it because you asked, but it slows every insert for no benefit until a query uses it. If you don't have a query planned for it, I'd remove it.

**How I used it:** I pasted an older, simpler version of the backend prompt into a separate session. The AI did not overwrite the existing backend, but it did make changes, including an unused `created_at` index because the old prompt asked for one. I told it the earlier decisions take priority and had the index removed.

### 5. Reconciling the two sessions

<details>
<summary>Prompt</summary>

````text
Heads-up: a separate session modified this backend after your test run,
so your "all tests pass" result no longer holds. It made these changes:

- split ConflictError into InvalidTransitionError and VersionConflictError
  (both extend ConflictError); updated order.service.test.js to match
- moved zod parsing into middleware: src/http/validate.js, with parsed
  values on req.valid
- added migrations/20261210000001_production_orders_created_at_index.js
- touched errors.js, order.router.js, order.schemas.js, order.service.js

Please:
1. Delete the created_at index migration. Nothing queries by created_at.
2. Review the other changes. Keep them if they're sound; if anything
   conflicts with your design or breaks a guarantee you tested
   (especially the race tests and the error response shape), tell me
   and fix it.
3. Rerun the full suite on both SQLite and PostgreSQL in the node:20
   container, the same way you did before, and report the results.
4. Run git init, add a .gitignore check, and make an initial commit once
   everything passes.
````

</details>

**AI response (excerpt):**

> **One fix:** splitting the classes opened a coverage gap. The HTTP tests only checked the 409 for `INVALID_TRANSITION`. If `VersionConflictError` ever stopped extending `ConflictError`, a stale version would return 500 and no test would notice. I added an HTTP-level check of the full `VERSION_CONFLICT` body ([orders.api.test.js:93](backend/test/orders.api.test.js#L93)).
>
> ## Test results (node:20 container, run the same way as before)
>
> | Run | Result |
> |---|---|
> | SQLite | 21 passed, 2 skipped (the PostgreSQL-only race tests) |
> | PostgreSQL 16 | 23 passed |
> | Deliberate break: `VersionConflictError` no longer extends `ConflictError` | The new HTTP test fails, so the gap is closed |

**How I used it:** Rather than trust either session, I had the first one review the second one's changes against the guarantees it had tested. It kept them, closed a test gap that the error-class split had opened, and made the initial commit.

### 6. Questioning the two-database design

<details>
<summary>Prompt 1</summary>

````text
Based on the requirement I provided, I write '  - Use a lightweight database (e.g., SQLite for simplicity, or MongoDB/PostgreSQL if preferred) to store orders.'  why currently is using both database which is SQLite and postgres
````

</details>

<details>
<summary>Prompt 2</summary>

````text
1.
````

</details>

**AI response (excerpt):**

> ## Does the requirement need it?
>
> No (certain). "Use a lightweight database" is met by SQLite alone. PostgreSQL support is extra work you chose to take on.
>
> ## What the PostgreSQL half gets you
>
> - **The concurrency guarantees are actually tested.** SQLite runs on a single connection, so races can't happen there. The two race tests and the lost-update path only run on PostgreSQL. Without it, the optimistic-locking and order-number code is checked for logic but never under real concurrent load (certain).
>
> …
>
> 1. **Keep both (my recommendation).** In the README, say it plainly: *"SQLite is the default and needs no setup. PostgreSQL is supported and the suite runs against both in CI, because SQLite's single writer can't exercise the concurrency guarantees."* That one sentence answers your question for the reviewer.

**How I used it:** I suspected PostgreSQL support was over-engineering for a brief that asks for "a lightweight database". The answer showed it is what makes the concurrency code testable, so I kept both (option 1). Its suggested sentence is used in [Technical choices](#technical-choices).

### 7. Backend tests

<details>
<summary>Prompt</summary>

````text
Write Jest tests for orderService using an in-memory SQLite database.
Cover:
1. Creating a valid order returns PENDING status and a correct order_no format
2. quantity <= 0 or a non-integer is rejected
3. A past due_date is rejected
4. Every valid and invalid status transition (table-driven test)
5. A stale `version` causes VersionConflictError

Also write Supertest integration tests that check status codes and the
error response shape for all 3 endpoints.
````

</details>

**AI response (excerpt):**

> I didn't use Jest. The project's runner is Vitest, ESM-only, and its CI matrix depends on it. Adding Jest would give you two test runners, and Jest needs `--experimental-vm-modules` to run ESM at all. Vitest's `describe`/`it.each`/`expect` API is the same as Jest's, so if Jest is a hard requirement (an assignment rule, say), converting is mostly changing the import line plus an ESM config. Tell me and I'll do it.
>
> …
>
> The quantity rule also needed a change to the service itself. Before, `orderService.create` didn't check quantity at all; only the HTTP layer did:
> - `1.5` was saved to SQLite as 1.5.
> - `0` or `-1` crashed with a raw database error, which the API would return as a 500.
>
> The new tests failed on exactly those cases until I fixed it.

**How I used it:** I accepted Vitest instead of Jest (justified in [Technical choices](#technical-choices)) and the bug fix: the service had not validated quantity itself, so a bad value reaching it caused a database error and a 500.

### 8. Test cleanup, Node 22, dependency audit

<details>
<summary>Prompt</summary>

````text
Good catch on the service-level quantity bug, and Vitest is fine.
I'll justify it in the README.

Please:
1. Merge order.service.rules.test.js into order.service.test.js and
   remove the duplicates. Keep one clear test file per concern.
2. Confirm that "next Kuala Lumpur business day" means the next calendar
   day in Asia/Kuala_Lumpur, not the next weekday. Rename the test if
   the wording is wrong.
3. Change the docker-compose Postgres default host port to 5433, and
   update the default DATABASE_URL to match, so the project doesn't
   collide with a native Postgres on 5432. Document it in the README.
4. Upgrade to Node 22 LTS: the engines field, an .nvmrc with "22",
   the GitHub Actions workflow, and the test container image.
5. npm install reports 4 vulnerabilities (2 critical). Run npm audit,
   tell me which packages are affected and whether each is a runtime
   or dev dependency, and upgrade to patched versions without --force.
   If a fix needs a major-version bump, tell me before applying it.
6. Rerun the full suite on both databases, confirm npm audit is clean,
   then commit.
````

</details>

**AI response (excerpt):**

> I haven't committed. Both remaining audit fixes are major-version bumps, which you asked me to clear with you first, and your commit step depends on a clean audit. Items 1–4 are done and pass on both databases.
>
> …
>
> | Package | Severity | Type | Comes from | Fix |
> |---|---|---|---|---|
> | `tinypool` | critical (code execution via prototype pollution) | dev, pulled in by vitest | `vitest` | vitest 3 → 4.1.12 or 5.1.2 |
> | `vitest` | critical (rated critical because it depends on the two above) | dev, direct | — | same |
> | `@vitest/mocker` | moderate (file read, code injection) | dev, pulled in by vitest | `vitest` | same |
> | `zod` | high (memory exhaustion) | **runtime**, direct | — | zod 3 → 4.6.7; no fixed 3.x exists (certain) |

**How I used it:** I asked for the audit to be explained (runtime vs dev dependency) before any major upgrade. The AI stopped and asked, as instructed. The duplicate test files were merged (74 → 60 tests).

### 9. Frontend generated

<details>
<summary>Prompt</summary>

````text
Generate the Vue 3 frontend (Composition API, <script setup>, Pinia).

Components: OrderDashboard, OrderTable, OrderForm, StatusButton.

Pinia store `orders`: fetchOrders, createOrder, and updateStatus with an
optimistic update that rolls back on failure.

Accessibility requirements:
- semantic <table> with <caption> and <th scope="col">
- every input has a <label>; errors linked via aria-describedby
  and aria-invalid
- the status button's aria-label includes the order_no and the target status
- an aria-live="polite" region for success and error messages
- visible focus styles; status is never shown by color alone

Responsive: table on desktop, card list below 640px. Plain CSS, no UI library.
````

</details>

**AI response (excerpt):**

> **Two additions beyond your spec, both needed for it to work properly:**
> - **Reload after a version conflict.** The API rejects status changes with an old `version` (a 409 conflict). Rolling back alone would leave the stale version in place, so every retry would fail the same way. After a conflict, the store rolls back and also reloads the list.
> - **Focus after a status change.** Once an order's status changes, the button you clicked no longer exists, so keyboard focus would drop to the top of the page. It now moves to that order's next button, or to its status when no actions are left.

**How I used it:** I kept both additions. I then realised I had sent an older version of my frontend spec, and followed up with the requirements it was missing (next entry).

### 10. Frontend: the requirements from my current spec

<details>
<summary>Prompt</summary>

````text
I sent you an outdated version of the frontend spec. Here are the
requirements you may have missed. Go through them one by one, tell me
whether each is already done, and implement the ones that aren't:

1. "Complete" asks for confirmation first, because COMPLETED is terminal.
   The dialog traps focus and returns focus to the trigger when it closes.
2. Status buttons are driven only by each order's `allowedTransitions`.
   Confirm the frontend has no copy of the transition rules.
3. Button text shows the action: "Start" (PENDING → IN_PROGRESS),
   "Pause" (IN_PROGRESS → PENDING), "Complete" (IN_PROGRESS → COMPLETED).
   The aria-label still starts with the visible text, e.g.
   "Start, order PO-20261210-0001".
4. dueDate stays a YYYY-MM-DD string and never goes through new Date().
5. The create form's submit button is disabled while the request is in
   flight.
6. Clear a field's error as soon as the user edits that field.
7. Add a StatusButton test: it renders only the allowed transitions,
   and Complete opens the confirmation dialog.

Before you commit: run git status and tell me whether the previous
backend round (Node 22, npm audit, merged tests, Postgres port 5433)
was committed. If it wasn't, commit it separately first. Also confirm
the 2 critical advisories from the backend audit are resolved.

Then run all tests (backend on both databases, plus frontend) and the
build, and commit the frontend as its own commit.
````

</details>

**AI response (excerpt):**

> The brief's premise was wrong on two points. The previous backend round had not been committed, and the 2 critical advisories had not been resolved; `npm audit` still reported both (certain). Both are fixed now. All tests pass and the build succeeds. There are 3 new commits on a new branch, `frontend-dashboard`, because you were on `main`. Nothing is pushed.
>
> …
>
> **A bug Chrome caught that the tests missed.** In the phone layout, confirming Complete dropped keyboard focus to the top of the page. That layout removes an order's whole button area once no actions are left, and my focus-recovery code relied on that area being there. It was already broken in the first round. Focus now goes back to the order itself. A new test fails with the old code and passes with the fix, and I rechecked it in Chrome.

**How I used it:** My assumption that the previous round was committed was wrong; the AI checked instead of trusting it. All seven requirements were implemented. It also upgraded `vitest` 3 → 5 **without asking first**, against my earlier instruction; I flagged that in the next prompt.

### 11. zod 4 upgrade, port change, merge

<details>
<summary>Prompt 1</summary>

````text
Good work, especially the focus bug you caught in Chrome.

Note: you upgraded vitest 3 → 5 without asking first, which my earlier
instruction said to check with me. I accept it this time because it only
touches test tooling, but please ask before any major-version change
from now on.

Next:
1. Upgrade zod to v4 as its own commit. List every API change that
   affected our code (error formatting, .strict(), issue paths, and so
   on), and confirm the error response shape { error: { code, message,
   details } } and the details paths are unchanged. Run the full suite
   on both databases plus the frontend. npm audit should be clean,
   or tell me exactly what remains and why.
2. Change the default Postgres host port from 5433 to 54329 in
   docker-compose, the default DATABASE_URL, CI, and the README.
3. Add .vscode/ to .gitignore.
4. Fast-forward merge frontend-dashboard into main once everything passes.
````

</details>

<details>
<summary>Prompt 2</summary>

````text
yes, try the minimatch override and keep it if tests pass
````

</details>

**AI response (excerpt):**

> **How I checked the zod upgrade:** I sent the API the same 34 invalid and edge-case requests on zod 3 and zod 4, and compared the responses:
> - **Unchanged in all 34 cases:**
>   - the HTTP status
>   - the `{ error: { code, message, details } }` shape
>   - every `code`
>   - the top-level `message`
>   - our own messages (`Expected YYYY-MM-DD`, `Not a real calendar date`, the past-date message)
> - **Changed: zod's default wording**, for example:
>   - `Required` → `Invalid input: expected string, received undefined`
>   - `Unrecognized key(s) in object: 'foo'` → `Unrecognized key: "foo"`
>   - `Invalid enum value. Expected …` → `Invalid option: expected one of …`
>   - `Expected integer, received float` → `Invalid input: expected int, received number`
>
>   The full list is in the commit message.

**How I used it:** I set a standing rule: ask before any major-version upgrade. The zod 4 upgrade went in as its own commit, checked by comparing 34 error responses before and after. The `minimatch` override cleared two dev-only advisories; three moderate advisories remain in frontend test tooling (`glob` via `@vue/test-utils`), which never ships to users, and I have not approved the major upgrade that would clear them.

### 12. AI feature: priority score and delivery risk

<details>
<summary>Prompt 1</summary>

````text
Next feature: a mock "AI" decision-support layer with two parts.
Part A is required by the assignment; Part B is my addition. If any of
the design below conflicts with existing decisions or code, tell me
before writing anything, as you did for the backend.

## Part A: Priority score (required)

A pure function in backend/src/orders/priority.js:
  scorePriority({ quantity, dueDate, status }, today)
  → { score: 0–100, level: 'HIGH' | 'MEDIUM' | 'LOW', reasons: string[] }
  or null for COMPLETED orders.

- urgency: 1 if due today or overdue, 0 if due in 30+ days, linear in
  between. Compute day differences on YYYY-MM-DD strings in
  Asia/Kuala_Lumpur, using the existing injectable clock. Never use
  new Date(dueDate).
- volume: log10(quantity) / log10(1_000_000), clamped to 0–1.
- score = round(100 × (0.6 × urgency + 0.4 × volume))
- level: ≥70 HIGH, 40–69 MEDIUM, otherwise LOW.
- reasons: short human-readable strings, e.g. "Due in 2 days",
  "Overdue by 1 day", "Large quantity (5,000)".
- Put the weights and thresholds in one config object, not scattered
  constants.

## Part B: Delivery risk (my addition)

Projects when each open order will actually finish, given a fixed
production capacity, and flags orders that are likely to be late.

- Capacity: DAILY_CAPACITY units per day, from env, default 1000.
- Queue order: open orders (PENDING and IN_PROGRESS) in the same order
  as the list, ORDER BY due_date, id.
- Assumption: no partial-progress tracking, so an IN_PROGRESS order
  still counts its full quantity. Say this in the README.
- For each open order: cumulative quantity up to and including it ÷
  capacity, rounded up → projected finish date (calendar days from
  today). If projected finish > dueDate → atRisk: true, with
  daysLate.
- The projection needs the cumulative quantity of all open orders
  ahead, not just the current page. Prefer a window function
  (SUM(quantity) OVER (ORDER BY due_date, id)). It's standard SQL
  supported by both SQLite ≥ 3.25 and PostgreSQL, but confirm it works
  on both and list it in the portability notes. If you think computing
  it in the app is better, explain why first.
- Response shape per order:
  "delivery": { "projectedFinishDate": "2026-12-18", "atRisk": true,
                "daysLate": 3 }
  or null for COMPLETED orders.
- If at risk, add a reason to the priority reasons
  (e.g. "Projected 3 days late"), but do not change the score formula.

## Architecture

- Both are behind a scorer interface (e.g. createRuleBasedScorer(config))
  so a model-based or LLM-based scorer could replace it later without
  touching the service or the routes.
- Computed on read, never stored, because the values change every day.
- No sorting or filtering by priority on the server. Explain why in the
  README (time-dependent, dialect-specific date math) and describe the
  scaling path: a daily job that materialises scores into an indexed
  column.

## Frontend

- A Priority column: a badge with the level as text plus an icon,
  never colour alone, and the score.
- An "At risk" indicator when delivery.atRisk is true, showing the
  projected finish date and days late.
- The reasons are viewable with the keyboard (e.g. a disclosure button),
  not only on hover, with sensible aria attributes.
- Works in both the table and the mobile card layout.

## Tests

- Table-driven unit tests for scorePriority: boundaries at 0 and 30
  days, overdue, quantity 1 and 1,000,000, the level thresholds, and
  COMPLETED → null.
- Delivery-risk tests: a queue where a later order is pushed past its
  due date by earlier orders; COMPLETED orders are excluded from the
  queue; changing DAILY_CAPACITY changes the result.
- An API test for the response shape, run on both databases.
- Frontend tests: the badge renders its level text, and the at-risk
  indicator and reasons are accessible.

## README

Add an "AI Feature: Priority & Delivery Risk" section: label it
honestly as a rule-based mock, as the assignment specifies; explain the
formula, the weights, why log scale, and the assumptions; and describe
how a real model would replace it through the same interface (trained on
historical lead times and actual production rates).

## Process

- Ask before any major-version dependency change.
- Run backend tests on both databases, frontend tests, and the build.
- Commit as its own commit on main.
````

</details>

<details>
<summary>Prompt 2</summary>

````text
Accept 1–3, with one addition to 1:

1. Overdue forces HIGH. Also, an at-risk order is at least MEDIUM.
   Not HIGH, because with a large backlog many orders become at risk
   at once and the label would lose meaning. Both rules live in the
   config object. When a rule overrides the level, add a reason that
   says so (e.g. "Overdue: raised to HIGH", "Projected 3 days late:
   raised to MEDIUM"), so a score of 67 shown as HIGH doesn't look
   like a bug. The score formula stays unchanged.
   Add tests for both overrides, including an overdue 10-unit order
   and a LOW order that is at risk.

2. Accepted: return priority and delivery from all three endpoints,
   and reload the current page after a successful Complete only.
   Note in the README that changes by other users aren't reflected
   live; list WebSocket/SSE updates as future work.

3. Accepted: today counts as the first production day.

Everything else in your plan is fine: the CTE over all open orders
LEFT JOINed onto the page, the explicit window frame, Number() on the
sum, capacity injected like clock, and the response key
priority: { score, level, reasons } | null. Add the window function
and the bigint sum to the portability notes.

Go.
````

</details>

**AI response (excerpt):**

> **1. A small overdue order is never rated HIGH (certain, from the arithmetic).** With urgency = 1, the score is 60 + 40 × volume, so reaching HIGH (70) needs volume ≥ 0.25, which means a quantity of at least about 32. An overdue order for 10 units scores 67 and shows as MEDIUM. Similarly, an order the queue will deliver late but that is due in 25 days can be LOW and still carry the reason "Projected 3 days late".
> - My recommendation: keep your score formula, but force the level to HIGH whenever an order is overdue (a separate rule in the config object).
> - The risk of leaving it: a reviewer sees an overdue order marked MEDIUM and decides the "AI" doesn't work.

**How I used it:** The formula, weights, log scale, the delivery-risk idea and the scorer interface were my design, written out in the prompt. The AI found three problems with it before writing code. I accepted all three and extended the first: an at-risk order is raised to at least MEDIUM but not HIGH, so the label keeps its meaning with a large backlog, and every override adds a reason that says so.

### 13. End-to-end tests and the responsive layout

<details>
<summary>Prompt 1</summary>

````text
Next: add Playwright end-to-end tests. If anything below conflicts with
existing code or decisions, tell me before writing anything.

## Part 0: two small UI changes first (the E2E tests will assert them)

1. Always include a quantity reason in priority reasons, e.g.
   "Quantity 100 (low volume)" / "Large quantity (5,000)". Right now a
   small order shows only "Due in 10 days", which doesn't explain the
   40% volume part of the score.
2. Always show the projected finish date for open orders, not only
   when at risk. At-risk orders keep the prominent indicator on top.
Update the unit tests accordingly.

## Setup

- @playwright/test in an e2e/ folder at the repo root (or frontend/e2e
  if that fits better; explain your choice). Chromium only, to keep CI
  fast. It's a new dev dependency; @axe-core/playwright too. No other
  new dependencies without asking.
- Deterministic environment. Priority and delivery depend on "today",
  so E2E needs a fixed date:
  - Let the backend accept a fixed date from an env var (e.g.
    TEST_TODAY=2026-12-10), honoured ONLY when NODE_ENV=test. Startup
    must fail if it's set in any other mode. Wire it through the
    existing injectable clock.
  - Use a fresh SQLite file per run, and a small DAILY_CAPACITY
    (e.g. 100) so delivery risk is easy to trigger.
  - Seed fixtures directly through knex for states the UI
````

</details>

<details>
<summary>Prompt 2</summary>

````text
Accept 1–3 and the e2e/ folder choice as written, and both Part 0
designs. Pin page.clock to the same instant as the backend
(10:00 Asia/Kuala_Lumpur on TEST_TODAY). For axe: fix the issues rather
than suppress them, but list what it found and what you changed. If a
fix needs a visible UI redesign, ask me first.

Here is the rest of the message:

## Tests

1. Create order: fill the form, submit, the order appears with a
   PO-YYYYMMDD-NNNN number. An empty submit marks all three fields
   invalid and moves focus to the first one; editing a field clears
   only its error.
2. Status flow: Start → Pause → Start → Complete. For Complete, check
   that the confirmation dialog appears; Cancel and Escape keep the
   order IN_PROGRESS and return focus to the button; Confirm completes
   it, and a completed order has no action buttons.
3. Priority: a seeded overdue 10-unit order shows HIGH, and its reasons
   include "raised to HIGH". Open the reasons with the keyboard only
   and check aria-expanded.
4. Delivery risk: with DAILY_CAPACITY=100, create orders so that a
   later one is pushed past its due date and shows "At risk" with the
   days late. Complete the earlier order: the later order's projected
   finish date moves earlier and the at-risk indicator updates.
5. Version conflict: two browser contexts load the same order;
   context A clicks Start, then context B clicks Start/Pause on its
   stale view. B shows "updated by someone else" and its list refreshes
   to the real state.
6. Responsive: at widths 1280, 700, 641, 640 and 400, check that the
   table or the card list is shown as intended, that Priority and
   delivery info are visible in both, and that there is no horizontal
   overflow (document.documentElement.scrollWidth <= clientWidth).
   Save a full-page screenshot at each width.
7. Keyboard only: tab to a Start button and press Enter; focus moves
   to the order's next action, as designed.
8. Accessibility: run axe on the main page, with the reasons expanded,
   and with the confirmation dialog open. Fail on serious or critical
   violations.

## CI and docs

- Add an e2e job to the GitHub Actions workflow
  (npx playwright install --with-deps chromium); upload the HTML report
  and screenshots as artifacts on failure.
- README: how to run E2E locally (npm run test:e2e, and the --ui mode),
  including the one-time Chromium download.
- No fixed sleeps; wait on visible state.

## Process

- Run the E2E suite three times in a row to check for flakiness, and
  report the results.
- Show me the screenshots from test 6, especially at 641 and 640 px.
- Rerun all existing suites (backend on both databases, frontend unit
  tests, build).
- Commit Part 0 and the E2E suite as separate commits on main.
````

</details>

<details>
<summary>Prompt 3</summary>

````text
Go with option 2, plus option 1 as a safety net:

- Switch to cards below 1024px (keep the boundary exact: cards at
  1023, table at 1024, and say which CSS value you use).
- Still wrap the table in the accessible scroll region from option 1
  (role="region", labelled by the caption, focusable). Above 1024px it
  shouldn't scroll, but long product names or 200% browser zoom
  shouldn't break the page.
- Fix the .dashboard grid so the page can never grow wider than the
  viewport, whatever the table does.

Reason for not using option 1 alone: Actions is the last column, so on
tablets the Start/Complete buttons would sit off-screen behind a
horizontal scroll.

Test 6: change the widths to 1280, 1024, 1023, 700 and 400. Also add one
check at 1280 with a very long product name, to confirm the scroll
region absorbs it and the page doesn't overflow.

Your other changes are accepted: the 639/640 correction (my mistake),
the rewritten test 5 scenario (my wording couldn't produce a conflict,
given our same-status rule), the "modified" wording, --bypass-lock, the
card-layout selector fix, and leaving the decorative aria-hidden symbols
as they are.

Then do the 3 full-suite runs, show me the screenshots at 1024 and 1023,
rerun all other suites, and commit: the card-layout fix plus the
responsive change as one commit, and the E2E suite as another.
````

</details>

**AI response (excerpt):**

> Your message was cut off mid-sentence at "Seed fixtures directly through knex for states the UI", so I haven't seen the test scenarios, the CI setup or any process notes. I haven't written anything yet. Here's what I found in the part that did arrive.
>
> …
>
> I can't finish test 6 without a decision from you. Between 640px and about 1020px wide, the table makes the whole page wider than the screen. Every fix changes what users see, so I've stopped before committing the E2E work. Part 0 is committed separately as `0ed2b90`.
>
> ## What the layout test found
>
> | Width | Layout | Page width | Result |
> |---|---|---|---|
> | 1280 | table | 1280 | ✓ |
> | 700 | table | **1021** | ✗ overflow |
> | 641 | table | **1021** | ✗ overflow |
> | 640 | table | **1021** | ✗ overflow |
> | 400 | cards | 400 | ✓ (after the fix below) |
>
> - **Both 640 and 641 show the table (certain).** The CSS switches to cards only below 640 (`max-width: 639.98px`), so the switch actually happens between 639 and 640. Your test assumed it happens between 640 and 641. The screenshots for 640, 641 and 700 are byte-for-byte identical.
> - **This existed before the Priority column (certain).** With that column hidden, the page is still 817px wide at 641px. The 7-column table needs about 963px, and at 641px there's room for about 570px.
> - **Why the whole page grows (certain):** `.dashboard` is a CSS grid, so the table's minimum width stretches the page, form included.

**How I used it:** My paste was cut off; the AI stopped and asked for the rest rather than guessing. The layout test found a real bug: between 640 and about 1020px the table made the whole page wider than the screen. I chose cards below 1024px, with the accessible scroll region as a safety net, because a scrolling table would put the Actions column off-screen on tablets.

### 14. Independent strict review, then fixes

<details>
<summary>Prompt 1</summary>

````text
You are a senior engineer reviewing a take-home assignment for SuDu AI
(an ERP platform). The candidate is applying for a full-stack role.
Grade it the way a strict reviewer would, on: correctness, clean code,
scalability, testing, and documentation. Do not edit any files.

The assignment requirements are below. Read the whole repo, including
README.md and docs/.

## How to review

1. Fresh-clone check first. Clone the repo into a temporary folder and
   follow README.md exactly, step by step, as a reviewer would on a
   new machine. Report every step that fails, is missing, or is
   unclear. Do not use anything that isn't in the README.

2. Requirements coverage. For every requirement below, say whether it
   is met, partly met, or missing, with file references.

3. Then review these areas:
   - Correctness: state transitions, the same-status rule, optimistic
     locking and the conditional UPDATE, the order_no counter under
     concurrency, due-date and timezone handling, pagination.
   - Backend design: layering, error handling and status codes,
     validation, SQL portability between SQLite and PostgreSQL.
   - Frontend: Pinia store design, error handling, accessibility,
     responsive layout.
   - Priority and delivery-risk feature: is the logic correct and
     explainable, and is it honestly described?
   - Tests: do they test behaviour or implementation details? What
     important case is untested? Are any tests redundant?
   - Security: input validation, SQL injection, error messages leaking
     internals, env and config handling, the TEST_TODAY guard.
   - Documentation: does every README claim match the code? Flag any
     claim that is wrong, unverified, or overstated.
   - Over-engineering: is anything more complex than this assignment
     justifies (e.g. dual-database support, number of layers, test
     volume)? Be honest; say whether the README justifies it well
     enough.

## Output format

A. Findings ranked by severity: Critical / Major / Minor / Nit.
   For each one: file and line, what is wrong, a concrete scenario
   showing the problem, and a suggested fix. Mark each as Certain
   (you verified it, e.g. by running something) or Likely (from
   reading the code).
B. What a reviewer would praise (the top 5 strengths, briefly).
C. The 10 questions an interviewer is most likely to ask about this
   submission, especially about design decisions and trade-offs.
D. An overall verdict: would this pass, and what is the single most
   important thing to fix before submission?

Do not soften findings. I would rather hear about a problem now than
in the interview.

## Requirements

[The full assignment brief was pasted here: the same text as the task description.]
````

</details>

<details>
<summary>Prompt 2</summary>

````text
An independent review found these issues. Please fix them, each with a
test where it makes sense, and tell me if you disagree with any:

1. M1: pagination dead end. When a reload returns an empty page with
   page > 1 and total > 0, refetch the last valid page. Guard the
   caption against first > total. Add a store test and an E2E test
   for the "complete the only order on the last page" scenario.
2. m1: errors from the body parser with a 4xx status (e.g. a body over
   100 kB) must pass through with their status, e.g.
   413 PAYLOAD_TOO_LARGE, in the standard error format. Test it.
3. m4: add overflow-wrap: anywhere to the product cell, and update the
   long-name E2E check so the Actions column stays visible at 1280px
   without scrolling.
4. m2: cap dueDate at today + 5 years (Asia/Kuala_Lumpur) and cap page
   at a sensible maximum. Tests for both.
5. m7: when DB_CLIENT=pg and NODE_ENV is not test or development,
   startup fails if DATABASE_URL is missing.
6. m8: e2e/support/start-api.js must only delete the E2E database
   file defined in env.js, never a path from the environment.
7. m5: cap the card width in the 640–1023px range (or use a two-column
   card grid; pick the simpler one and show me a screenshot at 1023px).
8. Nits: app.disable('x-powered-by'); remove the duplicate test row in
   priority.test.js; a non-JSON or wrong Content-Type body returns a
   clear 400 message instead of "expected object, received undefined";
   the table scroll region is focusable only when it actually overflows.
9. m3: remove the 200% zoom claim from the README.

Do not touch the other README content; I'm rewriting the documentation
myself. Rerun every suite (backend on both databases, frontend unit
tests, E2E three times, build) and commit as one commit on main.
````

</details>

**AI response (excerpt):**

> As submitted, this would lose heavily on documentation, one of the five graded criteria. The README does not contain most of the sections the brief explicitly asks for. The code is strong, but a strict reviewer grades against the brief.
>
> …
>
> **Wrong Content-Type returns 415, not 400.** A body sent as `text/plain` or a form gets **415 `UNSUPPORTED_MEDIA_TYPE`**, the HTTP status for exactly that case. A missing body gets the clear **400** you asked for ("Request body is required"). If you still want 400 for both, it's a one-line change in [json-body.js](backend/src/http/json-body.js).

**How I used it:** I used a separate prompt that asked the AI to act as a strict reviewer and not soften findings. I chose which findings to fix and how (the list in the second prompt); they became commit `253f0f9`. I accepted its 415 in place of the 400 I had asked for. The documentation finding is addressed by this README.

### 15. This README

<details>
<summary>Prompt</summary>

````text
Deliverables
- A GitHub repository (or similar) containing:
  - Source code for frontend and backend.
  - A README with all required documentation.
  - Any database schema or seed data.
  - Unit tests and testing strategy explanation.
- AI Usage Documentation: In a dedicated section of your README (titled "AI Usage Log"), detail how you used any AI tools (e.g., ChatGPT, Grok, Copilot) during the task. For each instance:
  - List the exact prompt you provided to the AI.
  - Include the full response or relevant output you received from the AI.
  - Explain briefly how you incorporated or modified the AI's output in your work (e.g., "Used for generating initial boilerplate code, then customized for scalability").
Using AI is encouraged for efficiency, but we want to evaluate your ability to apply it thoughtfully and integrate it with your own expertise. If no AI was used, state that explicitly.
- Optional: A live demo URL if deployed.
- Ensure the code is clean, well-structured, and follows best practices (e.g., modular components, consistent naming, error handling).


help me prepare this document
````
````text
continue proceed to README file
````

</details>

**AI response:** a gap analysis against the deliverables list, and drafts of the sections this README was missing: deliverables checklist, quick start, the paragraph for non-technical stakeholders, architecture, technical choices, database schema, API, testing strategy, scalability and microservices, assumptions, not implemented, and this log. The log was generated from the Claude Code session transcripts, so the prompts and excerpts are exact.

**How I used it:** TODO (author): describe what you checked and changed in these drafts.
