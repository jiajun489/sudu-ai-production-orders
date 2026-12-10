# Production orders API

Express 5 + Knex service for production orders, in [`backend/`](backend/). It runs on SQLite or PostgreSQL. The test suite runs against both, locally and in CI.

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

`docker-compose.yml` publishes the container on host port **5433**, not 5432. A natively installed PostgreSQL (Homebrew, Postgres.app) usually listens on `localhost:5432`. Docker can usually still bind the same port, so nothing fails at startup; the native server then silently answers connections to `localhost` instead of the container, and the tests fail with `role "orders" does not exist`.

The default `DATABASE_URL`, `postgres://orders:orders@localhost:5433/orders`, matches this port.

If 5433 is also taken on your machine, pick another port and pass it to both:

```sh
PG_PORT=54329 docker compose up -d --wait
DB_CLIENT=pg DATABASE_URL=postgres://orders:orders@localhost:54329/orders npm test
```

To check what is listening on a port: `lsof -nP -iTCP:5433 -sTCP:LISTEN`.
