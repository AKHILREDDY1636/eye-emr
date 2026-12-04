# Techdome Eye EMR

An outpatient Eye EMR with six role consoles sharing one patient and visit record. It is built step by step against the Techdome assessment brief; see [PLAN.md](PLAN.md) for the plan, the ERD, the endpoint list and the cut log.

**Status:**
- **Step 1 (platform):** gate verified live (4 Dec 2026). Login, roles, RBAC, audit log, migrations, seed and health check.
- **Step 2 (front office):** registration with UHID and duplicate warning, idempotent OPD visit, live queue board, visit Overview.
- **Step 3 (optometrist):** complete.
  - Worklist and the shared clinical frame (banner with allergy chip, stage bar with auto-save indicator).
  - Complaints, history and allergy, using keyboard type-ahead.
  - Vision with quick-pick.
  - Glass Rx with Near AUTO and override, ±0.25 arrow keys, Tab RE → LE.
  - IOP with corrected AUTO.
  - Auto-save with optimistic locking and offline retry.
  - Complete & send to Doctor.
- **Step 4 (doctor):** complete.
  - Worklist, with the read-only optometry Snapshot.
  - Diagnosis (eye only for eye-related items; the first is Primary).
  - Medicines with a server-side allergy check by salt: red row and blocking banner, Replace or Override with a reason.
  - Investigations through the Add Services picker.
  - Surgery advised, and review (default 1 W).
  - Sign & complete with a confirm dialog, which locks the visit and routes it to the counselor or billing.
  - Printable Rx.
- Counselor, billing and admin consoles still show their placeholder (Steps 5–7).

| | |
|---|---|
| Live frontend | https://eye-emr.vercel.app (Vercel, `client/`) |
| Live API | https://eye-emr.onrender.com · health: https://eye-emr.onrender.com/health (Render free tier: first request after idle can take ~1 min) |
| Database | Neon Postgres (migrated + seeded) |

---

## Repository layout

```
client/   React 19 + Vite 8 (JavaScript). Login page, app shell, one dashboard per role.
server/   Node 20 + Express 5 (JavaScript) + pg. One application, split into modules.
  migrations/       numbered .sql files (forward-only)
  seed/             eye-emr-seed.json (synthetic data from the assessment)
  src/config/       env validation
  src/platform/     db pool + transactions + migrator, auth (JWT, RBAC), audit, HTTP plumbing
  src/modules/<m>/  *.routes.js (HTTP) → *.service.js (rules) → *.repository.js (SQL)
  src/seed/         seed loader + CLI
  test/             unit + integration tests (real Postgres)
docker-compose.yml  local Postgres for development and tests (production uses Neon)
render.yaml         Render blueprint: API web service + static frontend
```

## Logins

Live: https://eye-emr.vercel.app. Password: shared privately with the evaluators; it is never in this repo.

The seed file `server/seed/eye-emr-seed.json` defines seven users and **contains no passwords**. As the seed file's own note specifies, `npm run seed` gives every user the password in the `SEED_PASSWORD` environment variable and stores only a bcrypt hash. You choose that value per environment. The production value is shared privately, never committed.

| Username | Name | Role | Lands on |
|---|---|---|---|
| `frontoffice` | Priya Sharma | FRONT_OFFICE | `/console/front-office` |
| `optom` | Kiran Reddy | OPTOMETRIST | `/console/optometrist` |
| `arjun.rao` | Dr. Arjun Rao | DOCTOR | `/console/doctor` |
| `counselor1` | Meena Iyer | COUNSELOR | `/console/counselor` |
| `counselor2` | Rahul Verma | COUNSELOR | `/console/counselor` |
| `billing` | Suresh Babu | BILLING | `/console/billing` |
| `admin` | System Admin | ADMIN | `/console/admin` |

Usernames are case-insensitive.

---

## Local development

**Prerequisites:**
- Node **20.19+**. `nvm use` picks it up from `.nvmrc`.
- Docker, for the local Postgres. Any Postgres 16 works if you point `DATABASE_URL` at it.

```bash
nvm use                                   # Node 20
npm run install:all                       # installs server/ and client/
npm run db:up                             # Postgres on localhost:5433 (dbs: eye_emr, eye_emr_test)

cp server/.env.example server/.env        # then edit: JWT_SECRET and SEED_PASSWORD
cp client/.env.example client/.env        # defaults are fine locally

npm run migrate                           # apply migrations
npm run seed                              # create/update the 7 users (password = SEED_PASSWORD)

npm run dev:server                        # API on http://localhost:4000 (restarts on change)
npm run dev:client                        # UI  on http://localhost:5173 (second terminal)
```

Open http://localhost:5173 and sign in with any username above and your `SEED_PASSWORD`.

Generate a `JWT_SECRET` with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Locally the browser only talks to Vite (`:5173`), which proxies `/api` and `/health` to Express. Same origin means no CORS during development.

### Tests

```bash
# Requires TEST_DATABASE_URL; the database name must contain "test" (it is wiped on every run)
export TEST_DATABASE_URL=postgres://emr:emr_local_dev@localhost:5433/eye_emr_test
npm test
```

The integration tests run migrations and the real seed file against a real Postgres. They then exercise every user's login and the full role × console RBAC matrix (7 × 6) over HTTP.

---

## Environment variables

### Server (`server/.env` locally, Render → Environment in production)

| Variable | Required | Example / default | Notes |
|---|---|---|---|
| `DATABASE_URL` | yes | `postgres://…/eye_emr` | Neon: use the **pooled** string with `?sslmode=require` |
| `JWT_SECRET` | yes | 48 random bytes | ≥ 32 chars; Render generates it |
| `JWT_TTL` | no | `8h` | token lifetime (`30m`, `8h`, `1d`) |
| `CORS_ORIGINS` | prod | `https://eye-emr-web.onrender.com` | comma-separated, exact origins, no trailing slash |
| `PORT` | no | `4000` | Render sets this itself |
| `NODE_ENV` | no | `development` | only `production` changes behaviour |
| `SEED_PASSWORD` | for `npm run seed` | — | ≥ 8 chars; placeholder values are refused |
| `SEED_FILE` | no | `server/seed/eye-emr-seed.json` | |
| `BCRYPT_COST` | no | `10` | 4–14 |
| `LOGIN_RATE_LIMIT` | no | `50` | login attempts per IP per 15 min |
| `DB_POOL_MAX` | no | `10` | |
| `LOG_LEVEL` | no | `info` | `debug`/`info`/`warn`/`error`/`silent` |
| `TEST_DATABASE_URL` | for tests | `…/eye_emr_test` | never the dev or prod database |

### Client (`client/.env`, or Render static-site env at build time)

| Variable | Notes |
|---|---|
| `VITE_API_URL` | API origin. Production value `https://eye-emr.onrender.com` is committed in `client/.env.production` (a host env var overrides it). Empty locally (Vite proxy). **Public: compiled into the bundle, so never put secrets here.** |
| `DEV_API_PROXY_TARGET` | Dev only. Where Vite proxies `/api`; default `http://localhost:4000`. |

---

## Deployment (free tier)

**Database: Neon.**
1. Create a project.
2. Copy the **pooled** connection string (with `sslmode=require`).

**Frontend: Vercel.**
1. New Project → import this repo → **Root Directory `client`** (Vite is detected; `client/vercel.json` sets build, output and the SPA rewrite).
2. No env vars are needed: `client/.env.production` already points at the API. A `VITE_API_URL` set in Vercel overrides it.
3. Put the Vercel production URL in the API's `CORS_ORIGINS` on Render.

**API (and an alternative static frontend): Render, using the blueprint in `render.yaml`.**
1. Render → New → Blueprint → choose this repo. This creates `eye-emr-api` (web service) and `eye-emr-web` (static site).
2. Set the variables marked `sync: false`:
   - `DATABASE_URL`: the Neon pooled URL.
   - `CORS_ORIGINS`: the `eye-emr-web` URL.
   - `VITE_API_URL`: the `eye-emr-api` URL.
3. Every push to `main` redeploys. The API's `npm start` applies pending migrations before it listens, so Neon is migrated on every deploy (safe to repeat: idempotent, checksum-guarded, advisory-locked).

**Seed production once, from your machine.** It is safe to re-run.

```bash
cd server
DATABASE_URL='<neon pooled url>' SEED_PASSWORD='<production password>' npm run seed
```

**Verify:**
- `curl https://<api>/health` returns `{"status":"ok","db":"ok"}`.
- In a private window, sign in as each of the 7 users on the frontend URL.

Render's free instance sleeps when idle, so call `/health` before a demo.

---

## How Step 1 rules are enforced

- **Authentication.**
  - `POST /api/auth/login` checks the bcrypt hash and returns an 8-hour JWT (HS256).
  - The client sends it as `Authorization: Bearer`. It is kept in `sessionStorage`, so it lasts one tab only.
  - Bearer tokens rather than cookies because the frontend and API are on different origins in production.
  - Unknown user and wrong password give the same 401 message, in about the same time.
  - Login is rate-limited per IP.
- **Authorisation (RBAC).**
  - Every `/api` route after login goes through `authenticate`, so the API denies by default.
  - Each route then declares its roles with `authorize(...)`, which returns 403 for any other role.
  - The user's role is re-read from the database on each request, so deactivating a user or changing a role applies immediately.
  - The UI hides other consoles, but the server is what enforces it.
- **Audit.**
  - `audit_log` records logins, failed logins, logouts and seed changes, written in the same transaction as the change.
  - Secrets are redacted before writing.
  - Database triggers block `UPDATE`, `DELETE` and `TRUNCATE`, so the table is append-only.
- **No data leaks.**
  - All `/api` responses send `Cache-Control: no-store`.
  - Logs hold the request id, method, path with ids masked, status, timing and user id, and never bodies or query strings.
  - Error bodies hold a code, a message and the request id only.
- **Migrations.**
  - Forward-only `.sql` files, each in a transaction with its bookkeeping row.
  - A transaction-level advisory lock makes concurrent deploys safe, including through Neon's pooler.
  - A checksum refuses to run if an applied file was edited.

## How Step 2 rules are enforced

- **One visit per patient per day:** `UNIQUE (patient_id, visit_date)` plus `INSERT … ON CONFLICT DO NOTHING`. Tested with 5 parallel requests, which produce exactly one row.
- **"Today":** always the Asia/Kolkata date, and `DATE` columns travel as `YYYY-MM-DD` strings.
- **UHIDs:** a sequence-backed DB default (`UH000001`), which widens and never truncates.
- **Every write:** one transaction and one `audit_log` row. Search terms, names and phone numbers never appear in URLs or logs.

## How Step 3 rules are enforced

- **Formulas:** `/shared` holds them (Near Rx, corrected IOP, start date, range flags). The server enforces them; the client imports the same files (`@shared`).
- **Out-of-range values** are flagged and saved, never blocked.
- **Signed visits are read-only twice over:** the service locks the visit `FOR SHARE` and refuses `SIGNED`, and a DB trigger rejects any write to the visit's clinical tables.
- **Auto-saved records** (vision, Glass Rx) use optimistic locking with a `version` column.

**After deploying Step 3A or 4A, load the new masters into Neon.** Step 4A adds diagnoses, bed categories, services and rates. This is safe to repeat and doesn't touch users or passwords:

```bash
cd server && DATABASE_URL='<neon pooled url>' npm run seed   # no SEED_PASSWORD → masters only
```

## API so far

| Method | Path | Access |
|---|---|---|
| GET | `/health` | public. DB ping, no secrets |
| POST | `/api/auth/login` | public. `{username, password}` → `{token, expiresAt, user}` |
| GET | `/api/auth/me` | any signed-in user |
| POST | `/api/auth/logout` | any signed-in user (records the event; client drops the token) |
| GET | `/api/consoles/{front-office,optometrist,doctor,counselor,billing,admin}` | only the matching role (else 403) |
| POST | `/api/patients` | FRONT_OFFICE. `{firstName, lastName?, gender: M/F/O, dob \| age, mobile, confirmDuplicate?}` → `201 {patient}` with `uhid`, `age`; `409 DUPLICATE_PATIENT_WARNING` with candidates |
| POST | `/api/patients/search` | FRONT_OFFICE. `{q}` (UHID, mobile or name; POST keeps it out of URLs) |
| GET | `/api/doctors` | FRONT_OFFICE. Active doctors for the visit form |
| POST | `/api/visits` | FRONT_OFFICE. `{patientId, doctorId}` → `201 {visit, created:true}`, or `200 {visit, created:false}` if today's visit exists |
| GET | `/api/queue` | all roles. Today's (IST) visits grouped by stage with waiting minutes |
| GET | `/api/visits/:id/overview` | all roles except ADMIN. Patient, visit, journey (time + user per stage), alerts |
| GET | `/api/visits/:id/workup` | OPTOMETRIST, DOCTOR, COUNSELOR, BILLING. Complaints, history, allergies, vision, Glass Rx (+ AUTO Near), IOP (+ corrected), flags, `editable` |
| GET | `/api/masters/complaints?q=` · `/api/masters/salts?q=` · `/api/settings/history` | any role. Type-ahead (starts-with first), salts, history options |
| POST / DELETE | `/api/visits/:id/complaints[/:cid]` | OPTOMETRIST. `{complaintId, eye?, durationN, durationUnit}`; eye required iff eye-related |
| POST / DELETE | `/api/patients/:id/history[/:hid]` · `/api/patients/:id/allergies[/:aid]` | OPTOMETRIST. History `{type, text, relation?}`; allergy `{salt}` or `{nkda:true}` |
| PUT | `/api/visits/:id/vision` · `/api/visits/:id/glass-rx` | OPTOMETRIST. Optimistic locking: send `version` (0 = new); stale → `409 STALE_VERSION` |
| POST | `/api/visits/:id/iop` | OPTOMETRIST. `{method, reIop, leIop, reCct, leCct}` → corrected IOP + flags |
| POST | `/api/visits/:id/send-to-doctor` | OPTOMETRIST. OPTOM → DOCTOR once; again → `409 STAGE_CHANGED` |
| GET | `/api/masters/diagnoses?q=` · `/api/masters/medicines?q=` · `/api/masters/services?q=&type=&orderable=1` | any role. Name/ICD; default medicines first with dose; services with GENERAL rate (paise) |
| POST / DELETE | `/api/visits/:id/diagnoses[/:did]` | DOCTOR. `{diagnosisId, eye?}`; eye iff eye-related; first = primary |
| POST / PATCH / DELETE | `/api/visits/:id/medicines[/:mid]` | DOCTOR. POST → `{medicine, clash, salt}`; PATCH `{overrideReason}` (≥ 5 chars); DELETE = replace |
| POST / DELETE | `/api/visits/:id/orders[/:oid]` | DOCTOR. `{serviceId, eye?}`; non-package investigations |
| PUT / DELETE | `/api/visits/:id/surgery-advice` | DOCTOR. `{packageServiceId, eye, priority: ROUTINE/URGENT, note?}` |
| PUT | `/api/visits/:id/review` | DOCTOR. `{n = 1, unit = W}` → review date |
| POST | `/api/visits/:id/sign` | DOCTOR. Re-checks allergies (`422 ALLERGY_CLASH`), locks, routes to COUNSELOR or BILLING |
| GET | `/api/visits/:id/rx` | DOCTOR, OPTOMETRIST, COUNSELOR, BILLING. Printable prescription data |
