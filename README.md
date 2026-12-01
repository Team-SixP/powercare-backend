# PowerCare NG — Backend

Electrical maintenance platform for Nigerian estates. Residents report electrical faults (often by scanning a QR code); the system groups related reports into incidents, flags dangerous faults and detects faults that keep coming back.

_Know the fault. Spot the danger. Prevent the repeat._

## Stack

Node.js 20+ · Express 5 · plain JavaScript (ES modules) · PostgreSQL + Prisma 6 · Zod · JWT · pino · Jest + Supertest

## Requirements

- Node.js 20 or newer
- A PostgreSQL database (a free [Neon](https://neon.tech) project, or a local Postgres)

## Setup

```bash
# 1. Install dependencies (also generates the Prisma client)
npm install

# 2. Create your env file and fill in the values
cp .env.example .env

# 3. Enable the project git hooks
git config core.hooksPath .githooks
chmod +x .githooks/commit-msg

# 4. Create the database tables
npm run db:migrate

# 5. (Optional) load the demo data
npm run db:seed

# 6. Start the fake AI triage service (separate terminal)
npm run mock:triage

# 7. Start the API
npm run dev
```

- API: http://localhost:4000/api/v1
- Health check: http://localhost:4000/api/v1/health
- API docs (Swagger UI): http://localhost:4000/api/docs

The app validates every environment variable at startup and exits with a list of what is missing or invalid.

The database is a Neon project with two branches: `main` (deployed app) and `dev` (local development). `DATABASE_URL` is the pooled connection the app uses; `DIRECT_URL` is the direct connection `prisma migrate` needs. Get both with the Neon CLI:

```bash
neon connection-string dev --database-name powercare --pooled --prisma   # DATABASE_URL
neon connection-string dev --database-name powercare --prisma            # DIRECT_URL
```

## Scripts

| Script                | What it does                                    |
| --------------------- | ----------------------------------------------- |
| `npm run dev`         | Start the API with nodemon (restarts on change) |
| `npm start`           | Start the API                                   |
| `npm test`            | Run the Jest test suite                         |
| `npm run lint`        | ESLint                                          |
| `npm run format`      | Prettier                                        |
| `npm run db:migrate`  | `prisma migrate dev`                            |
| `npm run db:seed`     | Load demo data                                  |
| `npm run mock:triage` | Start the fake AI triage service                |

## Project structure

```
src/
  app.js          Express app (no listen); imported by tests
  server.js       HTTP server + graceful shutdown
  routes.js       /api/v1 router
  config/         env (Zod-validated), prisma, logger
  middleware/     error handling, rate limiting, auth, validation
  lib/            shared helpers (AppError, tokens, Cloudinary, mailer, triage client)
  events/         in-process event bus
  modules/        one folder per feature: routes / controller / service / schemas
  docs/           openapi.yaml
prisma/           schema, migrations, seed
tests/            Jest + Supertest
mock-triage/      fake AI triage service for local development
```

## API conventions

- All routes live under `/api/v1`; public QR routes under `/api/v1/public`.
- Success: `{ data }` or `{ data, meta }` for paginated lists.
- Errors: `{ error: { code, message, details? } }`.
- Every response carries an `X-Request-Id` header that matches the request's log lines.

## Mock triage service

`mock-triage/` implements the AI triage contract (`POST /triage` with an `x-api-key` header) using keyword rules and a random confidence. Set `MOCK_TRIAGE_DELAY_MS` or `MOCK_TRIAGE_FAIL_RATE` in `.env` to simulate a slow or failing AI service.

## Tests

```bash
npm test
```

Tests load `.env.test` (dummy values only) and mock the database where needed, so they run without a real Postgres.
