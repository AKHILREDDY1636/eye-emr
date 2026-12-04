# PLAN.md — Techdome Eye EMR (4-hour build)

> Step 0 deliverable. Source of truth: *Techdome Eye EMR Senior Developer Assignment* (Dec 2026).
> Where a screen and a written rule disagree, the written rule wins. Cuts and deviations are logged at the bottom as they happen.

---

## 1. Technology stack and why

| Layer | Choice | Why |
|---|---|---|
| Frontend | **React 18 + Vite + JavaScript**, React Router, plain CSS with the spec's design tokens | Fast dev server and build; no TypeScript or CSS framework setup to slow a 4-hour build. |
| Backend | **Node.js 20 + Express + JavaScript** | Small and well known. Middleware is a natural place for RBAC, `no-store`, request IDs and error mapping. |
| Database | **PostgreSQL 16 (Neon free tier)** | Row locks (`SELECT … FOR UPDATE`), partial unique indexes, `CHECK` constraints and real transactions. The integrity rules depend on all four. |
| DB access | **`pg` (node-postgres)**, hand-written SQL, `pg.Pool` | Full control over transactions and locks, with no ORM magic hiding `FOR UPDATE`. One `withTx(fn)` helper. |
| Migrations / seed | Plain numbered `.sql` files + a ~40-line runner (`schema_migrations` table); `npm run seed` loads `eye-emr-seed.json` idempotently (upserts) | No extra tool to learn. Re-running is safe. Works the same against Neon in production. |
| Auth | Login → signed JWT (`jsonwebtoken`), sent as an httpOnly `SameSite=Lax` cookie **and** returned for `Authorization: Bearer` (for curl, the evaluator and the bonus CLI). Passwords hashed with `bcryptjs` at seed time, plaintext only in env. | Stateless, so no session table. |
| Validation | `zod` schemas per endpoint | One place for request shape checks. Domain rules stay in services. |
| Tests | **Vitest** (domain unit tests) + **supertest** against a real Postgres (integration and concurrency tests) | The concurrency guarantees (gapless numbers, OT slot) can only be proven against a real DB. |
| Monorepo | **npm workspaces**: `apps/web`, `apps/api`, `packages/domain` | One repo, one install, and pure calculation code shared by the UI preview and the authoritative server. |
| Architecture | **Modular monolith** | One deployable, one DB and one transaction scope, so money and slot rules never need distributed transactions. The code is still split by business module. |

**Money:** integer **paise** (`BIGINT`) everywhere. Never floats. Formatting happens in the UI only.
**IDs:** UUID (`gen_random_uuid()`), so no guessable sequential IDs appear in URLs.
**Time zone:** all "today" logic uses `Asia/Kolkata`. That covers visit date, FY, next working day and the never-in-future check.

### Repository layout

```
eye-emr/
├─ apps/
│  ├─ api/                    Express app (modular monolith)
│  │  ├─ src/
│  │  │  ├─ platform/         db pool + withTx, auth, rbac, cache, audit, errors, no-store, request-id, logger
│  │  │  ├─ modules/
│  │  │  │  ├─ auth/          routes · service
│  │  │  │  ├─ patients/      registration, history, allergies
│  │  │  │  ├─ visits/        visit create, queue board, overview, stage transitions
│  │  │  │  ├─ optometry/     complaints, vision, glass Rx, IOP
│  │  │  │  ├─ doctor/        diagnosis, medicines + allergy check, orders, surgery advice, review, sign
│  │  │  │  ├─ counselling/   dashboard, surgery booking, estimate, OT slots
│  │  │  │  ├─ billing/       advance receipts, bills, lines, payments, numbering
│  │  │  │  └─ masters/       services, rate list, packages, complaints, medicines (+ cache)
│  │  │  └─ app.js / server.js
│  │  ├─ migrations/          001_init.sql, 002_…
│  │  ├─ seed/                seed.js (reads eye-emr-seed.json)
│  │  └─ test/
│  └─ web/                    React + Vite
│     └─ src/ consoles/{front-office,optometrist,doctor,counselor,billing,admin}, shared/ (frame, type-ahead, api client)
├─ packages/
│  └─ domain/                 pure functions: nearRx, correctedIop, durationToStartDate, reviewDate,
│                             nextWorkingDay, lineNet, estimate, autoAdjust, payModesValid, formatBillNo, age↔dob
├─ .env.example
├─ render.yaml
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

  subgraph Render["Render free web service (single Node instance)"]
    STATIC[Express static<br/>serves Vite build]
    subgraph API["Express API /api"]
      MW["Middleware chain:<br/>request-id → auth (JWT) → RBAC policy<br/>→ zod validate → no-store on patient/visit/bill"]
      subgraph Modules["Domain modules (modular monolith)"]
        M1[patients]
        M2[visits + queue]
        M3[optometry]
        M4[doctor]
        M5[counselling]
        M6[billing]
        M7[masters]
      end
      DOM[["packages/domain<br/>pure calculations"]]
      CACHE[(In-process master cache<br/>X-Cache HIT/MISS<br/>invalidate on write)]
      AUDIT[Audit writer<br/>same transaction]
    end
  end

  DB[(Neon PostgreSQL<br/>constraints · row locks · partial unique indexes)]

  Browser -- "HTTPS, same origin, JWT cookie" --> STATIC
  Browser -- "fetch /api/*" --> MW --> Modules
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
| GET | `/health` | public | DB ping; used to wake Render |
| POST | `/auth/login` | public | `{username,password}` → cookie + token, `role`, `landing` |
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
| **Backend** | **Render free web service** (Node) | Build: `npm ci && npm run build -w apps/web`. Pre-deploy / start: `npm run migrate -w apps/api && node apps/api/src/server.js`. Migrations are idempotent and run on every deploy. Seed is run once manually (`npm run seed`) and is safe to re-run. Auto-deploy on push to `main`. |
| **Frontend** | **Served by the same Express service** from `apps/web/dist` (SPA fallback to `index.html`) | Same origin, so **no CORS**, the httpOnly cookie works in a private window, and there's one URL to test. Vite dev server proxies `/api` locally. *(Fallback if the build is slow: Vite app on Netlify / Cloudflare Pages with `VITE_API_URL` + CORS allow-list.)* |
| **Cache** | In-process | Acceptable because Render free runs **one instance**, as the brief says. Keys are versioned per master (`services:v{n}:…`) so a later swap to Upstash Redis is mechanical. |
| **Secrets** | Render env vars | `DATABASE_URL`, `JWT_SECRET`, `SEED_PASSWORD_<ROLE>` or one `SEED_PASSWORD`, `TZ=Asia/Kolkata`. `.env.example` is committed; `.env` is git-ignored. |
| **Config as code** | `render.yaml` blueprint | Reproducible service definition. |
| **Warm-up** | `GET /api/health` before the demo and evaluator run | Render free sleeps after inactivity. |

Live checklist (from the brief):
- env vars set on the host
- migrations + seed run against prod
- logins work in a private window
- every console loads
- `Cache-Control: no-store` visible on the live host

---

## 8. Assumptions and design decisions where the brief is unclear

### Data and seed
1. **`eye-emr-seed.json` is not in the workspace yet.** The ERD above is a sketch. Table and column names will follow the seed's shape (users, doctors, masters, rate list, packages, holidays, theatres/slots, pay modes, bed categories). Nothing beyond the brief and seed will be invented.
2. **"Seven seeded users" for six roles.** Roles and usernames come from the seed. Passwords come from env and are hashed at seed time.
3. **Bed categories differ between the brief's text (General/Twin/Private/Deluxe) and Screen 12 (General/Semi-Pvt/Private/Semi-Deluxe/Deluxe).** Use whatever the seed defines.
4. **Single branch, single bill series `OP`, receipt series `AR`.** Multi-branch is out of scope. FY is derived from the IST date: Apr–Mar → `26-27`.
5. **UHID format** isn't specified. It will be generated from a Postgres sequence, e.g. `UH` + zero-padded number (gaps are fine for UHID, unlike bill numbers), unless the seed shows a format.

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
10. **Clinical calculations are authoritative on the server.** The UI previews them using the same `packages/domain` functions. Out-of-range values are **flagged, not blocked**, per the brief (Sph ±30, Cyl ±10, Axis 0–180, IOP 0–80, CCT 300–800).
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

## Cut log (filled in during the build)

| Time | Step | What was cut | Why |
|---|---|---|---|
| | | | |
