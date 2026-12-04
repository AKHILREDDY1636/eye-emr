-- 004 · Step 4 doctor: diagnosis master, billing masters (bed categories,
-- services, rate list), and the doctor's visit records (diagnoses,
-- medicines, investigation orders, surgery advice). Every visit child table
-- gets the sign-lock trigger from 003.

-- ── Masters ──────────────────────────────────────────────────────────────
CREATE TABLE diagnosis_master (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 150),
  icd         text CHECK (icd IS NULL OR icd ~ '^[A-Z][0-9]{2}(\.[0-9A-Z]{1,4})?$'),
  eye_related boolean NOT NULL,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX diagnosis_master_name_uq ON diagnosis_master (norm_name(name));

CREATE TABLE bed_category (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z_]+$'),
  name text NOT NULL,
  sort smallint NOT NULL
);

CREATE TABLE service (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code          text NOT NULL CHECK (length(btrim(code)) BETWEEN 1 AND 20),
  name          text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 150),
  department    text NOT NULL,
  category      text NOT NULL,
  type          text NOT NULL CHECK (type IN ('OPD', 'IPD', 'ALL', 'PACKAGE')),
  eye_related   boolean NOT NULL,
  rate_editable boolean NOT NULL DEFAULT false,
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    uuid REFERENCES app_user (id),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    uuid REFERENCES app_user (id)
);
-- Codes and names are unique ignoring case AND spaces (§4): 'oct' = 'OCT'.
CREATE UNIQUE INDEX service_code_uq ON service (norm_name(code));
CREATE UNIQUE INDEX service_name_uq ON service (norm_name(name));

-- The price of every service per bed category (single branch). Money is
-- integer paise; never a float.
CREATE TABLE rate_list_item (
  service_id       uuid NOT NULL REFERENCES service (id),
  bed_category     text NOT NULL REFERENCES bed_category (code),
  rate_paise       bigint NOT NULL CHECK (rate_paise >= 0),
  max_discount_pct numeric(5, 2) NOT NULL DEFAULT 0 CHECK (max_discount_pct BETWEEN 0 AND 100),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       uuid REFERENCES app_user (id),
  PRIMARY KEY (service_id, bed_category)
);

-- ── Doctor's visit records ───────────────────────────────────────────────
CREATE TABLE diagnosis (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id     uuid NOT NULL REFERENCES visit (id),
  diagnosis_id uuid NOT NULL REFERENCES diagnosis_master (id),
  name         text NOT NULL, -- snapshot: the record reads the same if the master is renamed
  icd          text,
  eye          text CHECK (eye IN ('RE', 'LE', 'BE')), -- required iff eye-related (service rule)
  is_primary   boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid REFERENCES app_user (id),
  deleted_at   timestamptz,
  deleted_by   uuid REFERENCES app_user (id)
);
CREATE UNIQUE INDEX diagnosis_visit_uq ON diagnosis (visit_id, diagnosis_id) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX diagnosis_primary_uq ON diagnosis (visit_id) WHERE is_primary AND deleted_at IS NULL;

CREATE TABLE visit_medicine (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id        uuid NOT NULL REFERENCES visit (id),
  medicine_id     uuid NOT NULL REFERENCES medicine_master (id),
  eye             text CHECK (eye IN ('RE', 'LE', 'BE')),
  dose            text CHECK (dose IS NULL OR length(dose) <= 200),
  -- Allergy clash found when prescribed (the salt that matched), and the
  -- doctor's documented reason if they chose to override it.
  clash_salt      text,
  override_reason text CHECK (override_reason IS NULL OR length(btrim(override_reason)) >= 5),
  overridden_by   uuid REFERENCES app_user (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid REFERENCES app_user (id),
  deleted_at      timestamptz,
  deleted_by      uuid REFERENCES app_user (id)
);
CREATE UNIQUE INDEX visit_medicine_uq ON visit_medicine (visit_id, medicine_id) WHERE deleted_at IS NULL;

-- Billable investigations ("orders"). Billing references them from bill
-- lines (Step 6); it never updates these rows, so they stay immutable once
-- the visit is signed.
CREATE TABLE visit_order (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id   uuid NOT NULL REFERENCES visit (id),
  service_id uuid NOT NULL REFERENCES service (id),
  eye        text CHECK (eye IN ('RE', 'LE', 'BE')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user (id),
  deleted_at timestamptz,
  deleted_by uuid REFERENCES app_user (id)
);
CREATE UNIQUE INDEX visit_order_uq ON visit_order (visit_id, service_id) WHERE deleted_at IS NULL;

CREATE TABLE surgery_advice (
  visit_id           uuid PRIMARY KEY REFERENCES visit (id), -- at most one per visit
  package_service_id uuid NOT NULL REFERENCES service (id),
  eye                text NOT NULL CHECK (eye IN ('RE', 'LE', 'BE')),
  priority           text NOT NULL CHECK (priority IN ('ROUTINE', 'URGENT')),
  note               text CHECK (note IS NULL OR length(note) <= 500),
  advised_by         uuid NOT NULL REFERENCES app_user (id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  deleted_at         timestamptz -- soft delete; a new PUT revives the row
);

-- ── Sign-lock on every new visit child table ─────────────────────────────
CREATE TRIGGER diagnosis_sign_lock BEFORE INSERT OR UPDATE OR DELETE ON diagnosis
  FOR EACH ROW EXECUTE FUNCTION reject_write_on_signed_visit();
CREATE TRIGGER visit_medicine_sign_lock BEFORE INSERT OR UPDATE OR DELETE ON visit_medicine
  FOR EACH ROW EXECUTE FUNCTION reject_write_on_signed_visit();
CREATE TRIGGER visit_order_sign_lock BEFORE INSERT OR UPDATE OR DELETE ON visit_order
  FOR EACH ROW EXECUTE FUNCTION reject_write_on_signed_visit();
CREATE TRIGGER surgery_advice_sign_lock BEFORE INSERT OR UPDATE OR DELETE ON surgery_advice
  FOR EACH ROW EXECUTE FUNCTION reject_write_on_signed_visit();
