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

The API sends no CORS headers, so the Vite dev server proxies `/api` to it. To proxy to a different API port, set `API_URL`, e.g. `API_URL=http://localhost:4000 npm run dev`. A production deployment needs the same thing: serve `frontend/dist` and `/api` from one origin, e.g. behind a reverse proxy.

`npm test` (Vitest + jsdom) covers the store's optimistic updates and rollback, and the accessibility contract: labels, `aria-invalid`/`aria-describedby`, the live region, and focus after a status change.
