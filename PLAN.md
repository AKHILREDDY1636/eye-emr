# PLAN.md — Techdome Eye EMR (4-hour build)

> Step 0 deliverable. Source of truth: *Techdome Eye EMR Senior Developer Assignment* (Dec 2026).
> Where a screen and a written rule disagree, the written rule wins. Cuts and deviations are logged at the bottom as they happen.

### Revision after Step 1 (what changed from the original plan, and why)
| Original plan | Now | Why |
|---|---|---|
| npm workspaces `apps/web`, `apps/api`, `packages/domain` | Two independent packages: **`client/`** and **`server/`**, each with its own lockfile | Requested layout. Each folder deploys on its own (Render `rootDir`) with no workspace tooling. |
| Shared `packages/domain` for UI + server | **`/shared`** at the repo root (since Step 3A): pure ES modules (`dates.js`, `clinical.js`) with their own `package.json` (`type: module`). The server imports them by relative path (`server/src/domain/*` re-exports them); the client imports `@shared/*` through a Vite alias plus `server.fs.allow`. The server's result is authoritative; the client only previews. | One copy of each formula, so the preview can never disagree with the server. Render's `buildFilter` includes `shared/**`, so a formula change redeploys the API. |
| Express serves the built frontend (same origin, httpOnly cookie) | Frontend is a **separate Render static site**. The API has a **CORS allow-list** (`CORS_ORIGINS`). Auth is a **Bearer JWT** held in `sessionStorage`. | The frontend is deployed separately with CORS, as requested. Cross-site cookies are blocked by many browsers, so a Bearer header is the reliable option. |
| React 18 / Express 4 | React 19 + Vite 8 + React Router 7; Express 5; zod 4 | Current majors with no known advisories (`npm audit` clean). Express 5 forwards async errors natively. |
| `/api/health` | `GET /health` (outside `/api`) | Requested path. |
| Seed file missing | **Seed file present** (`server/seed/eye-emr-seed.json`). Passwords come from `SEED_PASSWORD`, per the seed's own note. | Resolves assumptions 1–3 below. |

---

## 1. Technology stack and why

| Layer | Choice | Why |
|---|---|---|
| Frontend | **React 19 + Vite 8 + JavaScript**, React Router 7, plain CSS with the spec's design tokens | Fast dev server and build; no TypeScript or CSS framework setup to slow a 4-hour build. |
| Backend | **Node.js 20 + Express + JavaScript** | Small and well known. Middleware is a natural place for RBAC, `no-store`, request IDs and error mapping. |
| Database | **PostgreSQL 16 (Neon free tier)** | Row locks (`SELECT … FOR UPDATE`), partial unique indexes, `CHECK` constraints and real transactions. The integrity rules depend on all four. |
| DB access | **`pg` (node-postgres)**, hand-written SQL, `pg.Pool` | Full control over transactions and locks, with no ORM magic hiding `FOR UPDATE`. One `withTx(fn)` helper. |
| Migrations / seed | Plain numbered `.sql` files + a ~40-line runner (`schema_migrations` table); `npm run seed` loads `eye-emr-seed.json` idempotently (upserts) | No extra tool to learn. Re-running is safe. Works the same against Neon in production. |
| Auth | Login → signed JWT (`jsonwebtoken`, HS256, 8 h), sent as `Authorization: Bearer` (browser keeps it in `sessionStorage`; same header works for curl, the evaluator and the bonus CLI). Passwords hashed with `bcryptjs`; plaintext only in env (`SEED_PASSWORD`). The user's role is re-read from the DB on every request. | Stateless tokens, but deactivation and role changes still apply immediately. |
| Validation | `zod` schemas per endpoint | One place for request shape checks. Domain rules stay in services. |
| Tests | **Vitest** (domain unit tests) + **supertest** against a real Postgres (integration and concurrency tests) | The concurrency guarantees (gapless numbers, OT slot) can only be proven against a real DB. |
| Monorepo | One repo, two packages: `client/`, `server/` (root `package.json` has convenience scripts only) | Each side installs, builds and deploys on its own. |
| Architecture | **Modular monolith** | One deployable, one DB and one transaction scope, so money and slot rules never need distributed transactions. The code is still split by business module. |

**Money:** integer **paise** (`BIGINT`) everywhere. Never floats. Formatting happens in the UI only.
**IDs:** UUID (`gen_random_uuid()`), so no guessable sequential IDs appear in URLs.
**Time zone:** all "today" logic uses `Asia/Kolkata`. That covers visit date, FY, next working day and the never-in-future check.

### Repository layout

```
eye-emr/
├─ server/                       Express app (modular monolith)
│  ├─ migrations/                001_auth_users_roles_audit.sql, 002_…   (forward-only)
│  ├─ seed/eye-emr-seed.json     assessment seed (synthetic)
│  ├─ src/
│  │  ├─ config/env.js           zod-validated env
│  │  ├─ platform/               db (pool, withTx, migrator), auth (JWT, authenticate, authorize, roles),
│  │  │                          audit, http (errors, request-id, no-store, validation), logger, cache (Step 7)
│  │  ├─ domain/                 pure calculations (Step 3+): nearRx, correctedIop, durations, nextWorkingDay, pricing, numbering
│  │  ├─ modules/
│  │  │  ├─ auth/ users/ consoles/ health/      ← Step 1
│  │  │  ├─ patients/            registration, history, allergies
│  │  │  ├─ visits/              visit create, queue board, overview, stage transitions
│  │  │  ├─ optometry/           complaints, vision, glass Rx, IOP
│  │  │  ├─ doctor/              diagnosis, medicines + allergy check, orders, surgery advice, review, sign
│  │  │  ├─ counselling/         dashboard, surgery booking, estimate, OT slots
│  │  │  ├─ billing/             advance receipts, bills, lines, payments, numbering
│  │  │  └─ masters/             services, rate list, packages, complaints, medicines (+ cache)
│  │  ├─ seed/                   loader + CLI
│  │  └─ app.js / server.js
│  └─ test/                      unit + integration (real Postgres)
├─ client/                       React + Vite
│  └─ src/ api/ auth/ components/ consoles/ pages/ styles/
├─ docker-compose.yml            local Postgres (dev + test DBs)
├─ render.yaml                   API web service + static site
├─ PLAN.md · README.md
```

Each module follows **routes → service → repo**:
- **routes** handle HTTP, RBAC, zod and headers.
- **service** holds domain rules and owns the transaction.
- **repo** holds SQL only.

A module calls another module's **service**, never its tables directly.

---

## 2. High-level architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (1440px desktop-first)"]
    FO[① Front office]
    OP[② Optometrist]
    DR[③ Doctor]
    CO[④ Counselor]
    BI[⑤ Billing]
    AD[⑥ Admin]
    QB[Queue board<br/>polls every 5s]
  end

  STATIC["Render static site (client/)<br/>Vite build + SPA rewrite"]

  subgraph Render["Render free web service: server/ (single Node instance)"]
    subgraph API["Express API /api"]
      MW["Middleware chain:<br/>request-id → CORS allow-list → authenticate (Bearer JWT)<br/>→ authorize (RBAC) → zod validate → no-store"]
      subgraph Modules["Domain modules (modular monolith)"]
        M1[patients]
        M2[visits + queue]
        M3[optometry]
        M4[doctor]
        M5[counselling]
        M6[billing]
        M7[masters]
      end
      DOM[["server/src/domain<br/>pure calculations"]]
      CACHE[(In-process master cache<br/>X-Cache HIT/MISS<br/>invalidate on write)]
      AUDIT[Audit writer<br/>same transaction]
    end
  end

  DB[(Neon PostgreSQL<br/>constraints · row locks · partial unique indexes)]

  Browser -- "HTTPS, static files" --> STATIC
  Browser -- "fetch API_URL/api/* (CORS)" --> MW --> Modules
  Modules --> DOM
  M7 <--> CACHE
  M4 & M5 & M6 -. read masters .-> CACHE
  Modules --> AUDIT
  Modules -- "pg Pool, withTx()" --> DB
  AUDIT --> DB
```

**Request lifecycle for a write:**
1. Auth and RBAC run.
2. zod validates the body.
3. The service opens `withTx`.
4. The service locks the parent row (`FOR UPDATE`) and checks state rules (e.g. visit not SIGNED).
5. It writes the data and the audit row in the same transaction.
6. It commits.
7. If masters changed, it invalidates the cache keys.
8. It responds.

---

## 3. Initial ERD sketch

Tables marked with `*` are minimal or seed-driven and will be adapted to the real `eye-emr-seed.json` shape. Every mutable table has `created_at/by`, `updated_at/by` and `deleted_at` (soft delete).

```mermaid
erDiagram
  APP_USER ||--o{ VISIT : "doctor of"
  PATIENT ||--o{ VISIT : has
  PATIENT ||--o{ PATIENT_HISTORY : "carries forward"
  PATIENT ||--o{ PATIENT_ALLERGY : "by salt / NKDA"
  VISIT ||--o{ VISIT_STAGE_EVENT : "journey"
  VISIT ||--o{ COMPLAINT : ""
  VISIT ||--o{ VISION_READING : ""
  VISIT ||--o| GLASS_RX : "one per visit"
  VISIT ||--o{ IOP_READING : ""
  VISIT ||--o{ DIAGNOSIS : ""
  VISIT ||--o{ MEDICINE_ORDER : "Rx"
  VISIT ||--o{ INVESTIGATION_ORDER : "billable"
  VISIT ||--o| SURGERY_ADVICE : ""
  SURGERY_ADVICE ||--o{ SURGERY_BOOKING : ""
  SURGERY_BOOKING ||--o{ BOOKING_ITEM : "package + services"
  OT_THEATRE ||--o{ SURGERY_BOOKING : ""
  PATIENT ||--o{ ADVANCE_RECEIPT : ""
  ADVANCE_RECEIPT ||--o{ RECEIPT_ADJUSTMENT : ""
  BILL ||--o{ RECEIPT_ADJUSTMENT : ""
  PATIENT ||--o{ BILL : ""
  VISIT ||--o{ BILL : ""
  BILL ||--o{ BILL_LINE : ""
  BILL ||--o{ BILL_PAYMENT : ""
  INVESTIGATION_ORDER |o--o| BILL_LINE : "billed on"
  SERVICE ||--o{ RATE_LIST_ITEM : "rate per bed category"
  BED_CATEGORY ||--o{ RATE_LIST_ITEM : ""
  PACKAGE ||--o{ PACKAGE_RATE : ""
  BED_CATEGORY ||--o{ PACKAGE_RATE : ""
  MEDICINE_MASTER ||--o{ MEDICINE_ORDER : ""
  COMPLAINT_MASTER ||--o{ COMPLAINT : ""

  PATIENT {
    uuid id PK
    text uhid UK
    text first_name
    text last_name
    text gender
    date dob
    text mobile
  }
  VISIT {
    uuid id PK
    uuid patient_id FK
    date visit_date "UK(patient_id, visit_date)"
    uuid doctor_id FK
    text clinical_status "OPTOM|DOCTOR|SIGNED"
    text queue_stage "OPTOM|DOCTOR|COUNSELOR|BILLING|DONE"
    timestamptz stage_entered_at
    timestamptz signed_at
    uuid signed_by
    int version "optimistic lock"
  }
  PATIENT_ALLERGY {
    uuid patient_id FK
    text salt "UK(patient_id, salt); NKDA flag"
  }
  GLASS_RX {
    uuid visit_id "UK"
    numeric re_sph_cyl_axis_add
    numeric le_sph_cyl_axis_add
    bool near_overridden
    int version
  }
  IOP_READING {
    uuid visit_id FK
    timestamptz taken_at
    text method
    numeric re_iop
    int re_cct
    numeric le_iop
    int le_cct
    int version
  }
  MEDICINE_ORDER {
    uuid visit_id FK
    uuid medicine_id FK
    text eye "RE|LE|BE"
    bool allergy_clash
    text override_reason
  }
  INVESTIGATION_ORDER {
    uuid visit_id FK
    uuid service_id FK
    text eye
    uuid billed_on_bill_line_id "UK nullable"
  }
  SURGERY_BOOKING {
    uuid id PK
    text status "PENDING|CONFIRMED|POSTPONED|CANCELLED"
    uuid theatre_id FK
    date surgery_date
    text slot "UK(theatre,date,slot) WHERE CONFIRMED"
    uuid bed_category_id
    text reason
    date follow_up_date
    int version
  }
  SERVICE {
    uuid id PK
    text code "UK normalized"
    text name "UK normalized"
    text department "immutable after save"
    bool eye_related
    bool rate_editable
    bool is_active
  }
  RATE_LIST_ITEM {
    uuid service_id "UK(service, bed_category)"
    uuid bed_category_id
    bigint rate_paise
    numeric max_discount_pct
  }
  ADVANCE_RECEIPT {
    uuid id PK
    text number "AR/26-27/NNNN UK"
    bigint amount_paise
    bigint available_paise "CHECK >= 0"
    text status "AVAILABLE|PARTIALLY_USED|USED"
  }
  BILL {
    uuid id PK
    text status "DRAFT|SAVED"
    text number "NULL until SAVED, UK"
    bigint net_paise
    bigint adjusted_paise
    bigint payable_paise
    int version
  }
  BILL_LINE {
    uuid bill_id FK
    text source_type "SERVICE|PACKAGE|ORDER"
    uuid source_order_id "UK where not deleted"
    text name_snapshot
    bigint rate_paise_snapshot
    int qty
    numeric discount_pct
    bigint net_paise
    text eye
  }
  BILL_PAYMENT {
    uuid bill_id FK
    text mode "CASH|UPI|CARD..."
    bigint amount_paise
  }
  BILL_SERIES_COUNTER {
    text series "PK(series, fy)"
    text fy
    int next_value
  }
  AUDIT_LOG {
    bigint id PK
    text entity
    uuid entity_id
    text action
    jsonb before
    jsonb after
    uuid user_id
    timestamptz at
  }
```

**Other tables:**
- Minimal or seed-driven `*` tables: `APP_USER`, `BED_CATEGORY`, `OT_THEATRE`, `HOLIDAY`, `COMPLAINT_MASTER`, `MEDICINE_MASTER` (with `salt`), `DIAGNOSIS_MASTER` (ICD), `DEPARTMENT`.
- Clinical child tables: `COMPLAINT` (duration n + unit, start_date, site), `VISION_READING`, `DIAGNOSIS` (is_primary, eye), `PATIENT_HISTORY` (type OCULAR/SYSTEMIC/FAMILY, relation).

**Key constraints in the database** (not just in code):

| Rule | DB mechanism |
|---|---|
| One visit per patient per day | `UNIQUE (patient_id, visit_date)` |
| No duplicate master names/codes ignoring case and spaces | `UNIQUE (lower(regexp_replace(code,'\s','','g')))`, same for name |
| No duplicate item in a visit / bill / booking | partial `UNIQUE (visit_id, master_id[, eye]) WHERE deleted_at IS NULL` (per child table) |
| Eye required on eye-related items | `CHECK (eye IN ('RE','LE','BE'))` + service-layer check against master `eye_related` |
| One booking per theatre + date + slot | `UNIQUE (theatre_id, surgery_date, slot) WHERE status='CONFIRMED'` |
| Order billed once | `UNIQUE (source_order_id) WHERE deleted_at IS NULL` on `bill_line` |
| Bill number unique; null for drafts | `UNIQUE (number)`, `CHECK ((status='DRAFT') = (number IS NULL))` |
| Advance never negative | `CHECK (available_paise >= 0 AND available_paise <= amount_paise)` |
| Allergy unique per salt | `UNIQUE (patient_id, salt)` |

---

## 4. API endpoints, grouped by module

All under `/api`. JSON in and out.
- **Roles:** FO = FRONT_OFFICE, OPT = OPTOMETRIST, DOC = DOCTOR, CNS = COUNSELOR, BIL = BILLING, ADM = ADMIN. "All" means any authenticated role.
- **No patient data in URLs:** patient search is a `POST` with a body, and paths carry UUIDs only.
- **Responses:** patient, visit and bill responses carry `Cache-Control: no-store`.

### Platform / Auth
| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/health` *(root, not under /api)* | public | DB ping; used to wake Render |
| POST | `/auth/login` | public | `{username,password}` → `{token, expiresAt, user{role, console}}` |
| POST | `/auth/logout` | All | |
| GET | `/auth/me` | All | user, role, allowed consoles (drives nav) |

### Patients (registration, history, allergy)
| Method | Path | Roles | Notes |
|---|---|---|---|
| POST | `/patients` | FO | Generates UHID. Returns `409 POSSIBLE_DUPLICATE` with matches (same mobile + first name) unless `confirmDuplicate:true`. |
| POST | `/patients/search` | All | `{q}` → UHID / name / mobile; starts-with first |
| GET | `/patients/:id` | All | demographics + age + allergy chips + history |
| POST / DELETE | `/patients/:id/history[/:hid]` | OPT, DOC | OCULAR / SYSTEMIC / FAMILY (+relation); no eye |
| POST / DELETE | `/patients/:id/allergies[/:aid]` | OPT, DOC | by salt, or `{nkda:true}` (mutually exclusive with salts) |

### Visits & queue
| Method | Path | Roles | Notes |
|---|---|---|---|
| POST | `/visits` | FO | `{patientId, doctorId}`. **Idempotent:** `INSERT … ON CONFLICT (patient_id, visit_date) DO NOTHING` then return the existing visit (`200` vs `201`). |
| GET | `/visits/:id` | All | full record (clinical + status + version) |
| GET | `/visits/:id/overview` | All | journey: each stage's entered time, owner, duration; alerts |
| GET | `/queue?date=` | All | board grouped by stage with waiting time. One query with joins, so no N+1. |
| POST | `/visits/:id/send-to-doctor` | OPT | OPTOM → DOCTOR |

### Optometry (auto-save; each write rejected with 423 `VISIT_LOCKED` once SIGNED)
| Method | Path | Roles | Notes |
|---|---|---|---|
| POST / PATCH / DELETE | `/visits/:id/complaints[/:cid]` | OPT | duration ↔ start date; site only if eye-related; dup → 409 |
| PUT | `/visits/:id/vision` | OPT | body includes `version`; stale → 409 `VERSION_CONFLICT` |
| PUT | `/visits/:id/glass-rx` | OPT | server computes Near unless overridden; returns `flags[]` for out-of-range |
| POST / PATCH / DELETE | `/visits/:id/iop[/:rowId]` | OPT | server computes Corrected IOP; flags out-of-range |

### Doctor
| Method | Path | Roles | Notes |
|---|---|---|---|
| POST / DELETE | `/visits/:id/diagnoses[/:did]` | DOC | eye required if eye-related; first = Primary |
| POST | `/visits/:id/medicines` | DOC | **server-side salt check.** Clash → saved with `allergy_clash=true`, response lists clash. |
| PATCH | `/visits/:id/medicines/:mid` | DOC | `{replaceWithMedicineId}` or `{overrideReason}` |
| DELETE | `/visits/:id/medicines/:mid` | DOC | |
| POST / DELETE | `/visits/:id/orders[/:oid]` | DOC | investigation from service master (+eye) |
| PUT | `/visits/:id/surgery-advice` | DOC | package, eye, priority, note; advised_by = current user |
| PUT | `/visits/:id/review` | DOC | `{n, unit}` → review date (default 1 W) |
| POST | `/visits/:id/sign` | DOC | locks row; rejects if any unresolved clash; SIGNED; routes to COUNSELOR or BILLING |
| GET | `/visits/:id/prescription` | All | printable Rx data |

### Counselling & OT
| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/counselling/dashboard?date=` | CNS | tiles, today's list, follow-ups due, upcoming OT |
| GET | `/ot/slots?date=&theatreId=` | CNS | free / taken |
| GET | `/calendar/next-working-day?from=` | All | Mon–Sat minus holidays |
| POST | `/surgery-bookings` | CNS | from advice; idempotent per advice (returns existing open booking) |
| GET / PATCH | `/surgery-bookings/:id` | CNS (GET also BIL) | PATCH includes `version` |
| POST | `/surgery-bookings/:id/estimate` | CNS | `{bedCategoryId, items, discounts}` → live estimate + `needsApproval` |
| POST | `/surgery-bookings/:id/confirm` | CNS | required fields, date ≥ next allowed, discount ≤ cap. Slot taken → **409 `SLOT_TAKEN`** (from unique index). Visit → BILLING. |
| POST | `/surgery-bookings/:id/pending` | CNS | requires `followUpDate` |
| POST | `/surgery-bookings/:id/postpone` · `/cancel` | CNS | requires `reason` |

### Billing
| Method | Path | Roles | Notes |
|---|---|---|---|
| POST | `/advance-receipts` | BIL | `Idempotency-Key` header. Number `AR/26-27/NNNN` from the counter in the same transaction. |
| GET | `/patients/:id/advance-receipts` | BIL | list + total available |
| POST | `/bills` | BIL | create DRAFT (no number) |
| GET | `/bills/:id` | BIL, CNS | lines, totals, deposited amount, preview of adjustment |
| GET | `/patients/:id/bills` | BIL | |
| PATCH | `/bills/:id` | BIL | header, `autoAdjust`, payments; `version`; DRAFT only |
| POST | `/bills/:id/lines` | BIL | add service (price snapshot from rate list for bed category) |
| PATCH / DELETE | `/bills/:id/lines/:lineId` | BIL | qty, discount%; DRAFT only |
| POST | `/bills/:id/get-investigations` | BIL | pulls un-billed orders for the visit; returns `pulled: 0` if none |
| POST | `/bills/:id/package` | BIL | pulls confirmed booking's package at its bed-category price/discount |
| POST | `/bills/:id/save` | BIL | **The critical transaction** (see §8). SAVED is immutable; re-save of a SAVED bill returns it unchanged (idempotent). |

### Admin masters (reads cached, writes invalidate)
| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/masters/services?q=&dept=&category=` | All | cached, `X-Cache` |
| POST / PATCH | `/masters/services[/:id]` | ADM | dup code/name → 409; department immutable |
| GET | `/masters/rate-list?bedCategoryId=` | All | cached |
| PUT | `/masters/rate-list/:serviceId` | ADM | rates per bed category + maxDiscountPct |
| POST | `/masters/rate-list/load-all` | ADM | bulk-create missing rows |
| GET | `/masters/packages` | All | with per-bed-category rates; cached |
| GET / POST / PATCH | `/masters/complaints[/:id]` | GET All · write ADM (+ users with master-add permission for "+ Add 'xyz'") | cached; type-ahead ordering |
| GET / POST / PATCH | `/masters/medicines[/:id]` | GET All · write ADM | with salt; cached |
| GET | `/masters/diagnoses`, `/masters/bed-categories`, `/masters/theatres`, `/masters/doctors`, `/masters/holidays` | All | cached |

### RBAC policy (one table in `platform/rbac.js`, applied by route)
| | FO | OPT | DOC | CNS | BIL | ADM |
|---|---|---|---|---|---|---|
| Register / visit | W | R | R | R | R | R |
| Optometry data | R | W (until signed) | R | R | R | R |
| Doctor data / sign | R | R | W | R | R | R |
| Surgery booking | – | – | R | W | R | R |
| Advance / bills | – | – | – | R | W | R |
| Masters | R | R | R | R | R | W |
| Queue board | R | R | R | R | R | R |

The evaluator's "optometrist calls a billing endpoint" check returns **403**.

---

## 5. The nine steps and their gates (from the assessment)

A gate must be **true on the live URL** before moving on. If a step overruns by more than 10 minutes, cut scope inside it, log the cut below, and move on. Push at the end of every step.

| # | Time | Work | Gate (true on live URL) |
|---|---|---|---|
| 0 | 0:00–0:10 | **Plan** | `PLAN.md` pushed: stack, ERD sketch, endpoint list, expected cuts. |
| 1 | 0:10–0:35 | **Platform**: monorepo, migrations, seed, auth, RBAC middleware, shared frame (app bar, patient banner + alert chips, stage bar + save indicator, section list), Render + Neon CD | Login as each seeded user lands on that role's console. Schema migrated, seed loaded, auto-deploy on push working. |
| 2 | 0:35–1:05 | **① Front office**: registration (age↔DOB, UHID, dup warning), OPD visit (idempotent), live queue board, Overview | Register Ajay, create his visit (idempotent), he appears in OPTOM on a live queue board; Overview shows his journey. |
| 3 | 1:05–1:45 | **② Optometrist**: complaints type-ahead (duration, site), history and allergy (banner chip), vision, Glass Rx (AUTO Near), IOP (AUTO corrected), auto-save, send to doctor | Complaints, history, allergy banner, vision, Glass Rx with AUTO Near, IOP with AUTO corrected; auto-save; send to doctor. |
| 4 | 1:45–2:20 | **③ Doctor**: snapshot, diagnosis (eye rule), medicines with server-side salt clash (Replace/Override), investigations via Add Services, surgery advised, review date, sign & lock, printable Rx | Diagnosis, medicines with blocking allergy check, investigations, surgery advised, sign & lock, printable Rx. |
| 5 | 2:20–2:50 | **④ Counselor**: dashboard, booking form, next working day, live estimate by bed category, discount cap, confirm into free OT slot | Dashboard + booking: live estimate by bed category, discount cap, confirm into a free OT slot, double-booking rejected. |
| 6 | 2:50–3:25 | **⑤ Billing**: advance receipt, bill with Get Investigations + Package, price snapshots, auto-adjust advance, split pay modes, draft vs saved numbering | Advance receipt; bill with Get Investigations + package; auto-adjust advance; split pay modes; draft vs saved numbering. |
| 7 | 3:25–3:45 | **⑥ Admin**: service master, rate list, complaint and medicine masters; cache with `X-Cache` and invalidation | Service + rate list + complaint masters; cached reads with `X-Cache`; a price change shows on the next bill, old bills unchanged. |
| 8 | 3:45–4:00 | **Harden & ship**: tests, README, evaluator run on live URL, wake app | Tests green, evaluator script run by me with pass/fail in the README, app warm. |

Check-ins happen at ~1:05 and ~2:50.

### Gate status
| Step | Gate | Evidence |
|---|---|---|
| 0 | ✅ Complete | `PLAN.md` pushed (commit `57b848a`). |
| 1 | ✅ **Complete, verified live 4 Dec 2026** | Frontend https://eye-emr.vercel.app · API https://eye-emr.onrender.com/health (`db: ok`). Neon migrated and seeded; all 7 seeded users log in and land on their own console; cross-role console calls return 403; CORS allows only the Vercel origin; `/api` responses carry `Cache-Control: no-store`. Auto-deploy on push: Vercel (frontend) + Render (API, migrates on start). 76 server tests green. Shared clinical frame deferred to Step 3 (see cut log). |
| 4 | ✅ **Doctor console complete**, evaluator steps 9–12 passed locally in Chrome (3 consecutive runs, 31 checks each); verify on the live URL after deploy | Step 9: Myopia with no eye → blocked. Step 10: Moxifloxacin → red row + "Allergy: Moxifloxacin" banner, Sign disabled. Step 11: Replace → Ciprofloxacin, OCT Retina BE (₹2,500), MICS LE Routine, review 1 M, sign via confirm dialog → read-only, Rx prints (Near Plano / +3.50), patient leaves the worklist and is in COUNSELOR. Step 12: API write after sign → 409. Also: combination-drop clash, Override… with reason, no advice → billing. |
| 4A | ✅ Doctor backend built and tested locally (UI is Step 4B) | Evaluator steps 9–12 via the API: Myopia without eye → 422; Moxifloxacin with a Moxifloxacin allergy → saved with clash, sign → 422 ALLERGY_CLASH; Replace with Ciprofloxacin; OCT Retina BE; MICS LE Routine; review 1 M; sign → COUNSELOR; Rx; any write after sign → 409 VISIT_SIGNED. 158 server tests green (incl. concurrent signs, concurrent primary diagnosis, trigger on every new child table). |
| 3 | ✅ **Optometrist console complete**, evaluator steps 3–8 passed locally in Chrome (3 consecutive runs, 33 checks each); verify on the live URL after deploy | Step 6: Near AUTO Plano/−0.50×180 and +3.50/−0.75×90 (cyan). Step 7: corrected IOP 16.0/24.0; Sph +35 flagged and saved. Step 8: hard refresh loses nothing, Complete & send → DOCTOR on the queue board. Also verified: 8 Rx fields typed fast → 1 PUT; slow network → max 1 request in flight and the intermediate value skipped; offline → "Offline – will retry" then saved; a second tab's save → "Changed elsewhere — reload". |
| 3B | ✅ Frame + complaints/history/allergy UI tested locally in Chrome | Evaluator steps 3–5 in the browser: type-ahead order, ↓ + Enter, duration `6` + `m`, site RE (blue), duplicate blocked, Headache row without site, Moxifloxacin → red banner chip. Offline write shows "Offline – will retry" and saves on reconnect; hard refresh keeps everything. Vision, Glass Rx, IOP and send-to-doctor UI are Step 3C. |
| 3A | ✅ Backend built and tested locally (UI is Step 3B) | Evaluator steps 3–8 via the API: type-ahead order, start date, duplicate 409, Headache without site, allergy, Near AUTO, Sph +35 flagged, corrected IOP 16.0/24.0, persistence, send → DOCTOR, second send 409. 140 server tests green. Sign-lock enforced in the service and by a DB trigger (verified with the service check disabled). |
| 2 | ✅ Built and tested locally; verify on the live URL after deploy | Evaluator steps 1–2 done by hand in Chrome against local Postgres: Ajay → `UH000001`, age 58; second visit create returns the same visit (`created:false`); Ajay in OPTOM on a board that refreshes every 5 s; Overview journey shows Registration + Optometrist with time and user. 105 server tests green (incl. 5 parallel visit creates → one row). Migration `002` runs on Render start. |

**Tests to have green by Step 8** (as listed in the brief):
- Near Rx
- Corrected IOP
- duration ↔ date
- next working day
- estimate & discount cap
- auto-adjust
- pay-mode sum
- **gapless numbering under 10 parallel saves**
- **OT slot double-booking**
- **sign-lock**

The domain-function tests are written alongside each step, not saved for the end.

---

## 6. Expected scope cuts if time runs short (in order: cut first → cut last)

Already out of scope per the brief: IPD, appointments, device import, slit lamp, templates, WhatsApp/SMS, ABHA, TPA/insurance, refunds, multi-branch, letterheads, plus every "SKIP" box on Screens 2–12.

If time runs short I cut **polish before rules, and never a server-side integrity rule**.

1. **All bonuses (B1–B10)** unless Steps 0–7 are done early. If one is attempted: B6 (SSE queue) or B9 (CI lint+test).
2. **Rate list validity dates** (bonus anyway). Admin "load all services" stays simple.
3. **Counselor dashboard richness**: keep tiles + today's list + OT list; drop the follow-ups-due panel styling.
4. **Vision quick-pick chips**: typed input only (still validated).
5. **Keyboard niceties**: arrow ±0.25 stepping and Tab RE→LE ordering. Enter-to-add in the type-ahead stays.
6. **Overview screen**: journey bar + per-stage time/owner only, with no per-stage clinical summary card.
7. **Printable Rx**: a plain `@media print` page, not a styled layout.
8. **Offline indicator**: "Saving… / Saved · hh:mm / Retry" only, with no local offline queue (B7).
9. **Admin medicine master edit UI**: add + deactivate only; complaint + service + rate list are kept because the evaluator uses them.
10. **"First consultation bill creates the visit"** (marked nice-to-have in F21).

**Never cut:**
- sign-lock
- allergy clash block
- idempotent visit
- gapless numbering
- OT unique slot
- price snapshot
- auto-adjust math
- pay-mode sum
- RBAC 403
- `no-store`
- `X-Cache` + invalidation
- audit log

---

## 7. Deployment approach (free tier only, Path B from the brief)

| Piece | Where | How |
|---|---|---|
| **Database** | **Neon Postgres** (free) | One project, `main` branch. `DATABASE_URL` uses the **pooled** connection string with `sslmode=require`. A separate Neon branch serves as the test DB if needed. |
| **Backend** | **Render free web service** (`rootDir: server`) | Build: `npm ci --omit=dev`. Start: `npm run migrate && npm start` (free plan has no pre-deploy hook; migrations are idempotent, checksum-guarded and advisory-locked). Seed is run once from a laptop against Neon (`npm run seed`) and is safe to re-run. Auto-deploy on push to `main`. |
| **Frontend** | **Render free static site** (`rootDir: client`) | `npm ci && npm run build` → `dist/`, SPA rewrite to `index.html`. `VITE_API_URL` = API origin (set at build). The API allows exactly that origin via `CORS_ORIGINS`. Locally the Vite dev server proxies `/api`, so there's no CORS in development. |
| **Cache** | In-process | Acceptable because Render free runs **one instance**, as the brief says. Keys are versioned per master (`services:v{n}:…`) so a later swap to Upstash Redis is mechanical. |
| **Secrets** | Render env vars | `DATABASE_URL`, `JWT_SECRET` (generated by Render), `CORS_ORIGINS`; `SEED_PASSWORD` only where the seed runs. `.env.example` is committed; `.env` is git-ignored. |
| **Config as code** | `render.yaml` blueprint | Reproducible service definition. |
| **Warm-up** | `GET /health` before the demo and evaluator run | Render free sleeps after inactivity. |

Live checklist (from the brief):
- env vars set on the host
- migrations + seed run against prod
- logins work in a private window
- every console loads
- `Cache-Control: no-store` visible on the live host

---

## 8. Assumptions and design decisions where the brief is unclear

### Data and seed
1. ~~Seed file missing~~ **Resolved:** the seed is in `server/seed/`. Money in it is whole rupees; the loaders convert to paise. Packages (MICS, SICS, TRAB) are **services with `type: PACKAGE`** and per-bed-category rates, so they share the rate list; no separate package-rate table is needed.
2. ~~Seven users for six roles~~ **Resolved:** two counselors (`counselor1`, `counselor2`), which suits the evaluator's simultaneous OT-booking probe. The seed holds no passwords: every user gets `SEED_PASSWORD`, stored as a bcrypt hash.
3. ~~Bed categories~~ **Resolved:** the seed defines GENERAL / TWIN / PRIVATE / DELUXE, matching the brief's text, not Screen 12.
4. **Single branch, single bill series `OP`, receipt series `AR`.** Multi-branch is out of scope. FY is derived from the IST date: Apr–Mar → `26-27`.
5. **UHID format (decided in Step 2):** `UH` + the next value of `patient_uhid_seq`, zero-padded to **at least** 6 digits: `UH000001`, `UH000002` … `UH999999`, then `UH1000000` (it widens; it never truncates). Generated by the DB function `next_uhid()` as the column default, so it is unique under concurrent registrations. Gaps are acceptable (a rolled-back registration burns a number); UHIDs only need to be unique, unlike bill numbers. The seed shows no UHID format.

### Clinical
6. **Visit states.** The brief describes two dimensions, so they're stored separately:
   - `clinical_status` (OPTOM → DOCTOR → SIGNED) controls editability.
   - `queue_stage` (OPTOM → DOCTOR → COUNSELOR → BILLING → DONE) is the board position.
   - Every change appends a `visit_stage_event` row with time + user, which powers the Overview journey and waiting time.
7. **Optometrist edits until signed.** While `clinical_status = DOCTOR`, the optometrist can still write optometry data. After SIGNED, **every** clinical write is rejected server-side. Each write locks the visit row (`SELECT … FOR UPDATE`) and checks status inside the same transaction, so a write racing a sign can't slip through.
8. **Optimistic locking scope.**
   - Single-row clinical records that are auto-saved (vision, Glass Rx, IOP row, surgery booking, bill draft) carry their own `version`, and a stale version → `409`.
   - Add/remove list items (complaints, diagnoses, medicines, orders) are inserts and soft-deletes guarded by unique indexes, so they need no version.
   - `visit.version` guards status transitions.
9. **Allergy check.**
   - A medicine whose salt matches a patient allergy is stored with `allergy_clash = true`.
   - Sign is rejected while any active clash lacks an `override_reason`. Replace soft-deletes the row and adds the new medicine (re-checked).
   - NKDA and salt allergies are mutually exclusive.
10. **Clinical calculations are authoritative on the server.** The API returns the computed values; any UI preview mirrors `server/src/domain` and is never trusted. Out-of-range values are **flagged, not blocked**, per the brief (Sph ±30, Cyl ±10, Axis 0–180, IOP 0–80, CCT 300–800).
11. **Duration → start date** uses calendar arithmetic (months via date add, not 30 days). A computed start date in the future is rejected.

### Counselling
12. **"Next working day"** = the first date after today that is Mon–Sat and not a seed holiday. Booking dates earlier than today are rejected. Today itself is allowed only if the seed or brief says so; the default is the next working day.
13. **OT slots** come from the seed (theatres × time slots). The partial unique index on `(theatre, date, slot) WHERE status='CONFIRMED'` is the real guard. A unique violation (`23505`) maps to `409 SLOT_TAKEN`. Postponing or cancelling frees the slot automatically, because the row is no longer CONFIRMED.
14. **Discount over `maxDiscountPct`** → estimate shows "needs approval" and confirm is rejected (`422`). The approval workflow is B2 (bonus).

### Billing
15. **Price snapshot moment.** The rate is copied onto the bill line **when the line is added to a draft** and never recomputed from today's prices afterwards. A saved bill is fully reproducible from its lines. (Evaluator step 25: the new bill shows ₹2,700, while `OP/26-27/0001` keeps ₹2,500.)
16. **Advance adjustment happens at Save, not at draft.**
    - A draft shows a *preview*: `min(available, net)`, payable, and advance left.
    - On Save, in the same transaction, the patient's receipts are locked `FOR UPDATE` (oldest first). The adjustment is recomputed and `receipt_adjustment` rows are written. Receipt `available` and `status` are updated.
    - If the recomputed payable no longer matches the submitted payments, Save fails with `409` and the UI refreshes.
    - This prevents two drafts from spending the same advance.
17. **Save transaction (gapless numbering)**, all inside one `BEGIN … COMMIT`:
    1. Lock the bill row and check it's DRAFT. If already SAVED, return it (idempotent).
    2. Validate: no line over its discount cap, eye present on eye-related lines, Σpayments = payable, at most one CARD/POS row.
    3. Lock the advance receipts and write the adjustments.
    4. `SELECT next_value FROM bill_series_counter WHERE series='OP' AND fy=$1 FOR UPDATE`, then increment.
    5. Set the number to `OP/26-27/NNNN` and the status to SAVED, mark pulled orders as billed, and write the audit row.
    6. Commit.

    Any failure rolls back the counter as well, which is why there are **no gaps**. Concurrent saves queue on the counter row lock and therefore get **consecutive** numbers. **Never `max()+1`.**
18. **Payable = 0** (fully covered by advance) needs **no** payment rows.
19. **When does the patient move to DONE?** The brief says "saving the final bill", and the evaluator saves two bills (step 21 doesn't move to DONE; step 23 does). Rule: after a save, if the visit has **no un-billed investigation orders and no confirmed-but-unbilled surgery package**, `queue_stage` → DONE. Otherwise it stays in BILLING.
20. **An order pulled into a draft is reserved** by the `bill_line.source_order_id` unique index. Deleting that draft line releases it. "Get Investigations" on another bill then finds nothing (evaluator step 24).
21. **Idempotency.**
    - Visit create is naturally idempotent (unique key).
    - Bill save is idempotent (already-SAVED returns the same bill).
    - Booking create is idempotent per advice.
    - Advance receipt create accepts an `Idempotency-Key` header, stored in an `idempotency_key (key, user_id, response)` table, so a double-clicked "Save receipt" doesn't take money twice.

### Platform
22. **Audit.** Every write records `created_by/at` and `updated_by/at`. Clinical and money tables (and masters) also get an `audit_log` row with before/after JSON, **written in the same transaction** as the change. Deletes are soft (`deleted_at`).
23. **Caching.**
    - Only **master** reads are cached: services, rate list, packages, complaints, medicines, diagnoses, holidays, theatres. Patient data is **never** cached.
    - Cache keys include the query (`complaints:v7:q=red`), and responses carry `X-Cache: HIT | MISS`.
    - Any master write bumps that master's version after commit, so all its keys invalidate at once. A rate change also bumps `packages` and `rate-list`.
    - Patient, visit, bill, queue and booking responses send `Cache-Control: no-store`.
    - Client type-ahead is debounced at 250 ms and cancels stale requests with `AbortController`.
24. **Type-ahead ordering** (evaluator step 3): `isDefault` items first when the query is empty. Otherwise contains-match, with starts-with first, then alphabetical.
25. **"+ Add 'xyz' as new"** is allowed for ADMIN. The "master-add permission" is modelled as a permission flag on the user from the seed, if present, otherwise ADMIN only.
26. **Security.**
    - No PII in URLs: search is a POST and paths carry UUIDs.
    - Logs contain request ID, user ID, route pattern, status and latency, with **no bodies**.
    - Error bodies carry a code and a generic message, never patient fields.
    - Secrets live in env only.
27. **Queue board refresh** polls every 5 s with one aggregated query (indexed on `visit_date, queue_stage`). SSE is bonus B6.
28. **Money arithmetic.**
    - Discount % is stored as `NUMERIC(5,2)`.
    - Line discount = `round(rate × qty × pct / 100)` in paise, half-up, done in one domain function.
    - Bill totals are the sum of line nets and are never recomputed from current prices.

---

## Step 2 decisions (front office)

- **Source documents.** `docs/SPEC.md` does not exist in the repo, so Step 2 follows the assessment PDF (Step 2, Screens 2–4, §4 rules, evaluator steps 1–2).
- **Registration input.** Exactly one of `dob` / `age` is accepted, never both. With `age`, DOB is estimated as *the same day and month as today, `age` years ago* (29 Feb → 28 Feb in non-leap years), so the age shown always equals the age typed, and `dob_is_estimated = true`. Age is never stored; it is computed for the IST date on every read. Limits: DOB not in the future, age 0–130, real calendar dates only.
- **Names.** `firstName` required; `lastName` optional (stored as `''`), because single-name patients are common. Letters from any script plus space `.` `'` `-`.
- **Mobile.** Exactly 10 digits, enforced by zod and by a DB `CHECK`. No country code, no spaces.
- **Duplicate warning is a warning, not a constraint.** Same mobile + same first name (case- and outer-space-insensitive) → `409 DUPLICATE_PATIENT_WARNING`, with candidates (id, UHID, name, age, gender) in `error.details`. The message itself carries no patient data. `confirmDuplicate: true` creates the patient and is audited as `CREATE_CONFIRMED_DUPLICATE`. The UI also offers "Use this patient".
- **Search.** `POST /api/patients/search {q}` (min 2 chars): UHID prefix, mobile prefix, or name contains; exact UHID/mobile first, then names starting with the term. LIKE wildcards in input are escaped. Results are FRONT_OFFICE only.
- **Visit idempotency.** One visit per patient per **IST** day, guaranteed by `UNIQUE (patient_id, visit_date)`. `INSERT … ON CONFLICT DO NOTHING`, then a `SELECT` of the existing row (READ COMMITTED sees a concurrent winner's committed row). New → `201 {created:true}` + one stage-log row + one audit row. Repeat → `200 {created:false}`, writes nothing. A repeat with a different doctor returns the existing visit unchanged.
- **Visit state columns.** `visit.status` (OPTOM/DOCTOR/SIGNED: clinical editability) and `visit.queue_stage` (board position) are separate, as planned. `version` is added now for optimistic locking in Step 3.
- **Journey.** `visit_stage_log` records each *entry* into a queue stage (time + user). The Overview's "Registration" step is the visit's `created_at`/`created_by`. A stage never entered while a later one was (e.g. Counselor when no surgery was advised) shows as *Skipped*.
- **Queue board.** One SQL query (visit ⋈ patient ⋈ doctor) for today's IST date, using the `(visit_date, queue_stage)` index. `waitingMinutes` = now − `stage_changed_at`, computed in SQL. The client polls every 5 s with `AbortController`, never overlaps requests, and stops while the tab is hidden. All six roles can read it.
- **Overview access.** Every role except ADMIN (admin has no clinical access). A malformed visit id returns 404, not 500.
- **Dates.** `pg` returns `DATE` as `'YYYY-MM-DD'` strings (type parser for OID 1082). "Today" is always `todayIST()` (Asia/Kolkata); Render runs in UTC.

## Step 3A decisions (optometry backend)

- **Formulas** (`/shared/clinical.js`, `/shared/dates.js`):
  - Lens maths in integer hundredths of a dioptre, so there is no float drift and Plano is `0`, never `−0`.
  - Corrected IOP is computed in tenths and rounded once.
  - `startDate` is calendar subtraction, clamping month ends (31 Mar − 1 M = 28 Feb).
  - Flags: `OUT_OF_RANGE` uses the §7 limits; `NOT_QUARTER_STEP` applies to Sph/Cyl/Add. Add has no range in the spec, so only its step is checked.
  - Flags are returned with the saved record and never block a save. Hard bounds in zod only stop values the columns can't store.
- **Complaint site:** required for eye-related complaints (RE/LE/BE/RE>LE/LE>RE/NA) → `422 EYE_REQUIRED`. Not allowed for others → `422 EYE_NOT_ALLOWED`. The same complaint twice in one visit (any eye) → `409 DUPLICATE`, backed by a partial unique index. Delete is soft and frees the slot.
- **History and allergy** belong to the patient, not the visit: they carry forward and are not sign-locked.
  - FAMILY requires a relation from the seed's `familyRelations`; other types must not have one. Duplicates (ignoring case and spaces) → 409.
  - Allergy is `{salt}` or `{nkda:true}`. The patient row is locked `FOR UPDATE`, so NKDA and salts can't coexist even under concurrent requests; a conflict → `409 ALLERGY_CONFLICT`. The salt is free text (type-ahead from `/api/masters/salts`) because patients can be allergic to drugs that aren't in our master.
- **Vision** is one JSON document per visit, `{distance|near: {unaided|pinhole|withGlasses|bcva: {re, le}}}`, restricted to the accepted VA lists in `/shared` (6/5…6/60, 5/60…1/60, CF, HM, PL, NPL; N5…N48).
- **Optimistic locking** (vision, Glass Rx):
  - The client sends the version it last saw; version 0 means "create".
  - `UPDATE … WHERE version = $v` updates 0 rows when the version is stale, which returns `409 STALE_VERSION` with `details.currentVersion`.
  - If two creates race, the loser hits the primary key and also gets `STALE_VERSION`. Tested with two parallel saves: exactly one wins.
- **Near override:** a per-eye manual Near (`nearOverride.re|le`) replaces AUTO for that eye only. `nearAuto` tells the UI which one is showing.
- **Sign-lock, twice:**
  1. Every visit write locks the visit `FOR SHARE` and refuses `SIGNED` (`409 VISIT_SIGNED`). Signing will `UPDATE` the visit, so it waits for in-flight writes, and later writes see `SIGNED`.
  2. Trigger `reject_write_on_signed_visit` on `visit_complaint`, `vision_reading`, `glass_rx` and `iop_reading` raises SQLSTATE `EMR01`, which the error handler maps to the same 409.
- **Send to doctor:** a single conditional `UPDATE … WHERE queue_stage='OPTOM' AND status='OPTOM'` moves both to DOCTOR. If 0 rows change → `409 STAGE_CHANGED`, so a double click never double-moves the patient. Writes a stage-log row and an audit row. The optometrist can still edit until the doctor signs.
- **Reads:** `GET /api/visits/:id/workup` is for OPTOMETRIST, DOCTOR, COUNSELOR and BILLING. Masters and settings are readable by every role.
- **Seed:** loads complaints, medicines (with salts), `historyOptions` and `familyRelations`, upserting by normalised name. Without `SEED_PASSWORD` it skips users entirely, so it can be run against Neon at any time without touching passwords. A re-run resets seeded master rows to the seed values.

## Step 3B decisions (optometrist UI, part 1)

- **Shared clinical frame** (`client/src/components/clinical/`): `ClinicalFrame` = `PatientBanner` + `StageBar` + section list + cards. The doctor and counselor consoles will reuse it.
  - **Banner allergy chip:** red `⚠ Allergy: <salts>` (#9F1C14 on #FDECEC), a green `NKDA`, or a neutral "Allergy not recorded".
  - **Stage bar:** Optometrist → Doctor → Counselor, with the current stage highlighted, plus the save indicator and the console's action slot.
- **Auto-save** (`useSaveTracker`): every write goes through `save(fn)`.
  - It shows `Saving…`, then `✓ Saved · HH:MM`.
  - On a network failure it shows `Offline – will retry` and retries **the same write** every 3 s until it succeeds. Writes are chained, so a retried write never overtakes a later one.
  - Business errors (409/422) are not retried; the card shows them inline.
  - After each successful write the workup is re-read, so the banner, section dots and cards always show what the server stored.
- **`<TypeAhead>`:**
  - Loads 250 ms after the last keystroke; a newer keystroke aborts the older request with `AbortController`.
  - Shows the default items on focus; ↑/↓ moves, Enter picks, Esc closes.
  - A `renderDetails` slot puts extra controls inside the highlighted row.
  - A lookup that failed offline re-runs on the browser's `online` event.
- **Complaint row:** duration number plus D/W/M/Y; the site (RE, LE, BE, RE>LE, LE>RE, NA) appears **only for eye-related complaints**.
  - Keyboard-first: Enter with no duration focuses the duration field, `6` then `m` sets 6 months, Enter adds.
  - The row previews the start date with the shared formula.
  - RE is blue (#1D4ED8), LE orange (#B45309); never OD/OS. Controls are ≥ 36 px.
- **History:** chips per type with × to remove, and an add field fed by the seed's `historyOptions` (free text allowed). Family history needs a relation picked from `familyRelations`.
- **Allergy:** a salt type-ahead from the medicine master, plus an `Add "<typed>"` entry for salts we don't stock. An explicit **Mark NKDA** button shows only while nothing is recorded; once a salt is recorded, NKDA is hidden (and vice versa).
- **Routing:**
  - The optometrist console is a worklist of today's OPTOM patients, plus DOCTOR patients ("editable until the doctor signs"), polled with the shared `useQueue` hook.
  - `/visits/:id/optometry` is the workup.
  - On the queue board, an optometrist's OPTOM cards open the workup; every other card opens the Overview.

## Step 3C decisions (optometrist UI, part 2)

- **`useAutoSave`** (vision, Glass Rx). No Save buttons on clinical screens.
  - **Timing:** saves ~800 ms after the last change, with **one request in flight**. Edits made meanwhile are sent next, using the newest value (intermediate values are skipped).
  - **Versions:** each save sends the version from the last server reply.
    - `409 STALE_VERSION` → "Changed elsewhere — reload". Saving stops, and a Reload button re-mounts the card from the server, so nobody's work is silently overwritten.
    - Network error → "Offline – will retry", with backoff of 1, 2, 4, 8, then every 15 s, always sending the newest value.
    - Any other error → "Not saved: …"; the next edit tries again.
  - **Safety nets:** a `beforeunload` warning while unsaved, and a flush on unmount. Display-only reformatting (`2` → `+2.00`) does not trigger a save.
- **Save indicator:** one per screen, combining every source. Precedence: conflict > not saved > offline > saving > saved.
- **Vision:** a 4 × 4 grid (Distance/Near × RE/LE × Unaided/Pinhole/With glasses/BCVA).
  - Values are typed (normalised to upper case) or quick-picked from the panel for the focused cell. The lists come from `@shared/clinical.js`, the same ones the server validates.
  - An unrecognised value is shown red and left out of the save.
  - Tab order is Distance RE → Distance LE → Near RE → Near LE.
- **Glass Rx:** two eye panels (RE blue, LE orange).
  - **Tab moves RE → LE** for the same field, then on to the next field: Sph → Cyl → Axis → Add.
  - ↑/↓ steps 0.25 D (Shift: 1.00 D); Axis steps 1° (Shift: 10°). Stepping uses integer hundredths, so there is no float drift.
  - **Near AUTO** (cyan #0EA5E9 on #CFFAFE) is `nearRx` from `@shared`, live while typing. "Override Near" switches that eye to manual (tag MANUAL); "Use AUTO Near" switches it back.
  - **Out-of-range** values get an amber outline and a "saved, please check" flag. Only text that isn't a number is held back.
- **IOP:** a list of timed rows.
  - The new row has method (NCT/GAT/iCare/Schiotz/Digital), RE, LE and CCT per eye.
  - The Corrected RE/LE columns are AUTO (`correctedIop` from `@shared`) and preview live.
  - **Add** (or Enter) saves the row. That button adds a record; it is not a Save button.
- **Complete & send to Doctor:**
  - First saves everything pending. If anything can't be saved (offline, conflict, invalid value), the patient is **not** sent.
  - Then calls `send-to-doctor`. On success the stage bar moves to Doctor and the patient appears in DOCTOR on the queue board. A second click (or another tab) gets `STAGE_CHANGED` and just shows the current state.

## Step 4A decisions (doctor backend)

- **Migration 004** adds:
  - `diagnosis_master`, `bed_category`, `service` (codes and names unique ignoring case and spaces, so `oct` = `OCT`), and `rate_list_item` (integer **paise**, `max_discount_pct` per service and bed category).
  - The doctor's visit tables `diagnosis`, `visit_medicine`, `visit_order` and `surgery_advice`, each with the sign-lock trigger.
  - Packages are services with `type = PACKAGE`.
- **Seed:** diagnoses and bed categories are upserted.
  - **Services and rates are insert-only.** Once loaded, the price list belongs to the admin (Step 7), and re-running the seed must never undo a price change.
  - Seed rupees × 100 → paise, so MICS General ₹35,000 = 3,500,000.
- **Eye rule** (§4) for diagnoses, medicines and orders: eye-related items need RE, LE or BE (`422 EYE_REQUIRED`); others must have none (`422 EYE_NOT_ALLOWED`). Surgery advice always needs an eye.
- **Primary diagnosis:**
  - The first one added is primary. A partial unique index allows one primary per visit.
  - Adding takes the visit row `FOR UPDATE`, so concurrent adds still give exactly one primary (tested).
  - Removing the primary promotes the earliest remaining diagnosis.
- **Allergy check by salt** (shared `allergyClash`): the medicine's salt is split on "+" and compared case-insensitively with the patient's allergy salts, so "Moxifloxacin + Dexamethasone" clashes for a Moxifloxacin allergy.
  - A clash is **saved** (red row) and returned as `{clash: true, salt}`.
  - It blocks signing until the doctor **replaces** the medicine (DELETE, then add another) or **overrides** with a reason (≥ 5 chars), which is stored with the overriding user and the salt.
  - Clashes are always recomputed against the **current** allergies, so an allergy recorded after prescribing still blocks signing (tested).
  - Override is refused (`422 NO_CLASH`) for a medicine that doesn't clash.
- **Orders:** non-PACKAGE services only (`422 PACKAGE_NOT_ORDERABLE`); duplicates per visit → 409. Billing will reference orders from bill lines and never update `visit_order`.
- **Surgery advice:** one per visit, a PACKAGE service only, eye required, ROUTINE/URGENT. `advised_by` is the signed-in doctor. DELETE is soft, and a later PUT revives the row.
- **Review date:** shared `reviewDate(today, n = 1, unit = 'W')`, with calendar maths (31 Jan + 1 M = 28 Feb). It is stored on `visit.review_date`, and the update itself refuses a signed visit.
- **Sign:** one transaction with a fixed lock order, **patient FOR UPDATE → visit FOR UPDATE**, so it can't deadlock with allergy edits, which also lock the patient first.
  1. The status must be DOCTOR: an optometrist hand-off that hasn't happened → `409 VISIT_NOT_READY`; already signed → `409 VISIT_SIGNED`.
  2. Every medicine is re-checked against the current allergies; any unresolved clash → `422 ALLERGY_CLASH` with the list.
  3. One conditional `UPDATE` sets SIGNED, `signed_at` and `signed_by`, and routes the visit: COUNSELOR if surgery was advised, else BILLING.
  4. A stage-log row and an audit row with before/after are written.
  - Two concurrent signs → exactly one succeeds (tested).
- **Reads:**
  - `GET /visits/:id/workup` now includes a `doctor` block: diagnoses, medicines with live clash/`blocking`, orders, surgery advice, review date and `unresolvedClashes`.
  - `GET /visits/:id/rx` returns the printable prescription data, including the Glass Rx. Readers: DOCTOR, OPTOMETRIST, COUNSELOR, BILLING.

## Step 4B decisions (doctor UI)

- **Frame:** the shared `ClinicalFrame` gained an `aside` slot. The doctor puts the **read-only Snapshot** there instead of the section list. The Snapshot shows complaints, history, allergy, vision, Glass Rx with Near (AUTO cyan) and the latest IOP measured/corrected, and has no inputs.
- **Worklist:** today's DOCTOR visits from the shared `useQueue` poll. On the queue board, a doctor's DOCTOR cards open `/visits/:id/doctor`. Signing moves the patient to COUNSELOR/BILLING, so they drop off the worklist.
- **Diagnosis:** type-ahead by name or ICD. The highlighted row shows RE/LE/BE **only for eye-related** items, and Enter without an eye shows a hint instead of saving. The list shows ICD, eye and the Primary tag.
- **Medicines:**
  - Type-ahead (default items first). The highlighted row shows an eye selector (eye-related drugs only) and a dose field whose placeholder is the default dose, which is used when the field is left empty.
  - The server's clash check decides; the UI only renders it:
    - a **red row** (#9F1C14 on #FDECEC) and a **blocking banner** "⚠ Allergy: <salt>"
    - **Replace** removes the medicine and focuses the picker
    - **Override…** opens a reason box (≥ 5 characters; the button stays disabled until then)
  - An overridden row stays amber and shows the reason.
- **Investigations:** the Add Services picker inline (Screen 7). One search box matches service, code, category or department. The results table shows category, department, rate (General), an eye selector for eye-related services, and Add. Already-ordered services are greyed. The "Selected services" table above shows the rates.
- **Surgery advised** and **Review** have no Save buttons: they save ~700 ms after the last change through the same save tracker (`useDebouncedSave`).
  - Advice saves only once package and eye are set. "No surgery advised" plus Confirm deletes it.
  - Review shows the resulting date live (shared `reviewDate`). **The default 1 W is written when the doctor first opens a visit without a review date**, so every signed visit has one.
- **Sign & complete:**
  - Lives in the stage bar. It is disabled while `unresolvedClashes > 0` (with the reason shown) or before the optometrist's hand-off.
  - A confirm dialog summarises the record and says where the patient goes (counselor if surgery was advised, else billing).
  - It flushes pending saves, then signs. A 422 ALLERGY_CLASH lists the medicines.
  - Afterwards the page reloads read-only: every input disappears or is disabled, the stage bar shows "Signed · read-only", and a banner links to the Rx and the worklist.
- **Printable Rx** (`/visits/:id/rx`, any clinical role):
  - Contents: patient, allergy, date, diagnoses, medicines with eye and dose (and any override reason), Glass Rx with Near rows (Sph 0 printed as **Plano**), investigations, surgery advised, review date, doctor name and signed time.
  - **Print** calls `window.print()`. Print CSS hides the app bar and buttons and uses A4 margins. An unsigned visit prints with a DRAFT mark.

## Cut log (filled in during the build)

| Time | Step | What was cut / deferred | Why |
|---|---|---|---|
| Step 1 | 1 | Shared clinical frame (patient banner + alert chips, stage bar + save indicator, section list) deferred to Step 3. Step 1 ships the app bar + role nav only. | The frame needs patient and visit data that only exist from Step 2/3. Building it empty would be untestable. |
| Step 2 | 2 | Overview per-stage cards show time, owner and time-in-stage only; the per-stage clinical summary (findings, diagnosis, booking, bill) is added by Steps 3–6 as that data exists. `alerts` is an empty list until the allergy banner in Step 3. | No clinical data exists yet. |
| Step 4B | 4 | Medicine rows have dose only (no separate frequency/days columns as in Screen 6); no Template / WhatsApp / Discharge / Referral buttons; Rx has no hospital letterhead. | Dose text covers frequency and duration ("1 drop 4 times a day x 7 days"); the rest is in the Step 4 SKIP box or out of scope (letterheads). |
| Step 4B | 4 | After signing, the surgery-advice and review fields show as disabled controls rather than plain text. | Read-only either way (and the API rejects writes); same layout before and after signing. |
| Step 4A | 4 | No "examination findings" grid, templates, drawing or referral letters (Step 4 SKIP box). Sign doesn't require a diagnosis. | Not in the Step 4 build list; the brief doesn't make a diagnosis mandatory. |
| Step 3C | 3 | IOP rows can't be edited or deleted (add-only); no "Copy RE → LE", no Auto-ref/PGP/retinoscopy tabs; vision has no "With CL" row. | Not in the Step 3 build list (Screen 5 SKIP box); add-only IOP matches the timed-reading model. |
| Step 3C | 3 | Near AUTO is not flagged when the computed value is out of range (e.g. Sph +35 + Add 2 = +37); the distance value that causes it is. | §7 flags input values; flagging the derived value would double-report. |
| Step 3B | 3 | On a SIGNED visit the UI makes history and allergy read-only too, although the API still allows them (they are patient-level). | Simplest correct-looking UI; editing allergy after signing belongs in the doctor/front-office flow later. |
| Step 3B | 3 | Client bundle is one 528 kB chunk (157 kB gzipped); Vite warns about size. No code-splitting yet. | Not a correctness issue; revisit in Step 8 if load time matters. |
| Step 3A | 3 | No endpoint to delete or edit an IOP row (only add); no "+ Add 'xyz' as new" for complaints (needs the master-add permission, Step 7). | Not in the Step 3 brief's endpoint list; the evaluator doesn't use them. |
| Step 3A | 3 | Masters responses are still `no-store`; the cache with `X-Cache` comes in Step 7. | Caching is Step 7's gate. |
| Step 2 | 2 | A queue card opens the **Overview** for every role (admin: not clickable). Opening the role's own console for that visit comes with Steps 3–6. | Those consoles don't exist yet. |
| Step 1 | 1 | Seed loads **users only**. Other sections (masters, rates, holidays, OT slots…) load in the step that creates their tables; `npm run seed` prints what it deferred. | Step 1 schema is limited to auth, users, roles and audit. |
