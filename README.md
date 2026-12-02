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
- API contract (raw OpenAPI JSON): http://localhost:4000/api/docs.json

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
| `npm run docs:lint`   | Lint the API contract (`src/docs/openapi.yaml`) |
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

## API contract

`src/docs/openapi.yaml` is the contract between the backend and the frontend: every endpoint, request, response, error code and example. Update it in the same PR as any API change; CI runs `npm run docs:lint`.

The frontend can build against it before the endpoints exist by running a mock server from the spec:

```bash
npx @stoplight/prism-cli mock https://powercare-api.onrender.com/api/docs.json
```

## API conventions

- All routes live under `/api/v1`; public QR routes under `/api/v1/public`.
- Success: `{ data }` or `{ data, meta }` for paginated lists.
- Errors: `{ error: { code, message, details? } }`.
- Every response carries an `X-Request-Id` header that matches the request's log lines.

## Mock triage service

`mock-triage/` implements the AI triage contract (`POST /triage` with an `x-api-key` header) using keyword rules and a random confidence. Set `MOCK_TRIAGE_DELAY_MS` or `MOCK_TRIAGE_FAIL_RATE` in `.env` to simulate a slow or failing AI service.

## CI/CD

GitHub Actions runs the checks, applies production migrations, deploys to Render and confirms the new version is live. The API runs on Render (free web service), the database on Neon (free Postgres).

### Branch flow

```
feature/*  ──PR──▶  dev  ──PR──▶  main  ──▶  production
             CI           CI          CI → migrate → deploy → health check
```

- Open a PR from `feature/*` into `dev`: CI runs.
- Open a PR from `dev` into `main`: CI runs again. Merging it starts the deploy.
- Nothing deploys unless the tests pass.

| Workflow         | Runs on                                                      | What it does                                                                                                                                                                                                                |
| ---------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`         | PRs to `main`/`dev`, pushes to `dev`, called by `deploy.yml` | **Lint, audit & validate**: ESLint, Prettier, `prisma validate`, `npm audit` (production, high+). **Tests (Postgres)**: `prisma migrate deploy` on a throwaway Postgres 16, then Jest with coverage (artifact kept 7 days). |
| `deploy.yml`     | Pushes to `main`, manual run                                 | Reuses CI → `prisma migrate deploy` on Neon → triggers the Render deploy hook → polls `/api/v1/health` every 15s for up to 10 min until it reports the pushed commit.                                                       |
| `dependabot.yml` | Weekly (npm), monthly (Actions)                              | Update PRs into `dev`. Dev dependencies are grouped; Prisma major versions are ignored.                                                                                                                                     |

### One-time GitHub settings

1. **Settings → Environments → New environment `production`**
   - Secrets: `DATABASE_URL` (Neon pooled URL, `main` branch), `DIRECT_URL` (Neon direct URL, `main` branch), `RENDER_DEPLOY_HOOK_URL` (Render → Settings → Deploy Hook).
   - Variable: `API_BASE_URL` (e.g. `https://powercare-api.onrender.com`, no trailing slash).
2. **Settings → Branches → branch protection** for `main` and `dev`:
   - Require a pull request before merging.
   - Require status checks to pass: **Lint, audit & validate** and **Tests (Postgres)**.

### One-time Render settings

- Build command: `npm ci`
- Start command: `npm start`
- Health check path: `/api/v1/health`
- Auto-deploy: **Off** (GitHub Actions triggers deploys after migrations).
- Environment variables: everything in `.env.example` with production values, plus `NODE_ENV=production` and `TRUST_PROXY=1`. Use the Neon `main` branch pooled URL for `DATABASE_URL`. Render sets `PORT` and `RENDER_GIT_COMMIT` itself.

Migrations run before the new code is deployed, so each migration must keep working with the version that is still running (add columns before using them; remove them in a later release).

## Tests

```bash
npm test
```

Tests load `.env.test` (dummy values only) and mock the database where needed, so they run without a real Postgres.
