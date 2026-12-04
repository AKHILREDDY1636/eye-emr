-- 002 · Step 2 front office: patients, OPD visits, visit stage log.

-- UHID = 'UH' + 6+ digit zero-padded number from this sequence, e.g. UH000001.
-- Sequences can leave gaps (a rolled-back registration burns a number); that
-- is fine for UHIDs, which only need to be unique, unlike bill numbers.
CREATE SEQUENCE patient_uhid_seq START 1;

-- Zero-pad to at least 6 digits but never truncate: plain lpad(n, 6) would
-- turn 1234567 into '123456' and collide with an existing UHID.
CREATE FUNCTION next_uhid() RETURNS text
LANGUAGE sql VOLATILE AS $$
  SELECT 'UH' || lpad(n::text, greatest(6, length(n::text)), '0')
    FROM (SELECT nextval('patient_uhid_seq') AS n) s
$$;

CREATE TABLE patient (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uhid             text NOT NULL UNIQUE DEFAULT next_uhid(),
  first_name       text NOT NULL CHECK (length(btrim(first_name)) BETWEEN 1 AND 60),
  last_name        text NOT NULL DEFAULT '' CHECK (length(last_name) <= 60),
  gender           text NOT NULL CHECK (gender IN ('M', 'F', 'O')),
  dob              date NOT NULL CHECK (dob >= DATE '1880-01-01'),
  dob_is_estimated boolean NOT NULL DEFAULT false, -- true when registered by age only
  mobile           text NOT NULL CHECK (mobile ~ '^[0-9]{10}$'),
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid REFERENCES app_user (id),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       uuid REFERENCES app_user (id),
  deleted_at       timestamptz
);

ALTER SEQUENCE patient_uhid_seq OWNED BY patient.uhid;

-- Duplicate warning (same mobile + first name) and search by mobile.
CREATE INDEX patient_mobile_idx ON patient (mobile) WHERE deleted_at IS NULL;

CREATE TABLE visit (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id       uuid NOT NULL REFERENCES patient (id),
  doctor_id        uuid NOT NULL REFERENCES app_user (id),
  visit_date       date NOT NULL, -- the Asia/Kolkata calendar date, supplied by the app
  -- Clinical state: controls editability (SIGNED = read-only for everyone).
  status           text NOT NULL DEFAULT 'OPTOM' CHECK (status IN ('OPTOM', 'DOCTOR', 'SIGNED')),
  -- Where the patient is on the queue board.
  queue_stage      text NOT NULL DEFAULT 'OPTOM'
                   CHECK (queue_stage IN ('OPTOM', 'DOCTOR', 'COUNSELOR', 'BILLING', 'DONE')),
  stage_changed_at timestamptz NOT NULL DEFAULT now(),
  signed_at        timestamptz,
  signed_by        uuid REFERENCES app_user (id),
  review_date      date,
  version          integer NOT NULL DEFAULT 1, -- optimistic locking for later steps
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid REFERENCES app_user (id),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       uuid REFERENCES app_user (id),
  -- One OPD visit per patient per day: the database guarantees it, even
  -- under concurrent requests; the API relies on it for idempotency.
  CONSTRAINT visit_patient_day_uq UNIQUE (patient_id, visit_date),
  CONSTRAINT visit_signed_consistent CHECK ((status = 'SIGNED') = (signed_at IS NOT NULL))
);

-- The queue board: one indexed range per day, grouped by stage.
CREATE INDEX visit_date_stage_idx ON visit (visit_date, queue_stage);

-- Append-only history of queue moves: powers the Overview journey
-- (when each stage was reached and by whom) and waiting times.
CREATE TABLE visit_stage_log (
  id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  visit_id uuid NOT NULL REFERENCES visit (id),
  stage    text NOT NULL CHECK (stage IN ('OPTOM', 'DOCTOR', 'COUNSELOR', 'BILLING', 'DONE')),
  at       timestamptz NOT NULL DEFAULT now(),
  by_user  uuid REFERENCES app_user (id)
);

CREATE INDEX visit_stage_log_visit_idx ON visit_stage_log (visit_id, at);
