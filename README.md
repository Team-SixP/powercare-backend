# PowerCare NG backend

API for reporting electrical faults in Nigerian estates. Residents scan a QR code on their flat or building and report a fault without logging in. The backend groups related reports into incidents, flags dangerous ones with keyword rules and an AI suggestion, and raises an alert when the same fault keeps coming back to a flat. Managers assign jobs to technicians and get live updates over SSE.

Node 20+, Express 5, plain JavaScript (ES modules), PostgreSQL with Prisma 6, Jest. Deployed on Render with the database on Neon.

## Running it

```bash
npm install                          # also runs prisma generate
cp .env.example .env                 # then fill it in
git config core.hooksPath .githooks
npm run db:migrate
npm run db:seed                      # optional: demo estate, Blocks A–C, staff (needs SEED_PASSWORD)
npm run mock:triage                  # only with TRIAGE_PROVIDER=http, in a second terminal
npm run dev
```

The API is at `http://localhost:4000/api/v1` and the docs at `/api/docs`. `npm run demo:outage` sends 12 "no power" reports from Block B, which should end up as one incident.

## Config

Every variable is listed in `.env.example` and checked at startup; the app exits with a list of what is missing or wrong. The ones that matter most:

- `DATABASE_URL` / `DIRECT_URL`: Neon pooled and direct URLs (`neon connection-string dev --database-name powercare [--pooled] --prisma`). Use the `dev` branch locally, `main` is production.
- `TRIAGE_PROVIDER`: `cloudflare` for Workers AI (needs `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_AI_TOKEN`), or `http` for the local mock.
- `APP_URL`: the frontend address. QR codes and email buttons link to it; without it the QR image endpoints return 503.
- `BREVO_API_KEY` / `MAIL_FROM`: email goes through Brevo's HTTP API because Render's free plan blocks SMTP.
- `CLOUDINARY_*`: report photos.

## Tests

`npm test`. Tests read `.env.test`. The database tests need `DATABASE_URL` pointing at a throwaway, migrated Postgres and are skipped when there isn't one. CI runs them against Postgres 16.

## API

`src/docs/openapi.yaml` is the contract with the frontend; change it in the same PR as the endpoint (CI runs `npm run docs:lint`). Responses are `{ data }` or `{ data, meta }`, errors are `{ error: { code, message, details? } }`, and every response has an `X-Request-Id` that matches the log lines.

## Deploying

Branch off `dev`, open a PR into `dev`, then release with a PR from `dev` into `main`. A merge into `main` runs CI, applies migrations to the Neon `main` branch, triggers the Render deploy hook and waits until `/api/v1/health` reports the new commit. Render auto-deploy is off, and its env vars are the ones in `.env.example` plus `NODE_ENV=production` and `TRUST_PROXY=1`.

Migrations run before the new code is live, so a migration has to work with the version still running: add a column before using it, drop it in a later release.
