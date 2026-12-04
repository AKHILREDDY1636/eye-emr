-- 003 · Step 3 optometry: clinical masters, settings, patient history and
-- allergy, and the optometrist's visit records (complaints, vision, Glass Rx,
-- IOP). A trigger makes every visit child table read-only once the visit is
-- SIGNED: the service checks first, the database is the backstop.

-- Normalised name for "no duplicates ignoring case and spaces" (§4).
CREATE FUNCTION norm_name(text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT lower(regexp_replace($1, '\s+', '', 'g')) $$;

-- ── Masters ──────────────────────────────────────────────────────────────
CREATE TABLE complaint_master (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  eye_related boolean NOT NULL,
  is_default  boolean NOT NULL DEFAULT false, -- shown before the user types
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid REFERENCES app_user (id),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid REFERENCES app_user (id)
);
CREATE UNIQUE INDEX complaint_master_name_uq ON complaint_master (norm_name(name));

CREATE TABLE medicine_master (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 150),
  salt         text NOT NULL CHECK (length(btrim(salt)) > 0), -- e.g. 'Moxifloxacin + Dexamethasone'
  eye_related  boolean NOT NULL,
  default_dose text,
  is_default   boolean NOT NULL DEFAULT false,
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid REFERENCES app_user (id),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   uuid REFERENCES app_user (id)
);
CREATE UNIQUE INDEX medicine_master_name_uq ON medicine_master (norm_name(name));

-- Small seed lists (historyOptions, familyRelations…), one JSON value per key.
CREATE TABLE app_setting (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ── Patient-level (carries forward to every visit; no eye) ───────────────
CREATE TABLE patient_history (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patient (id),
  type       text NOT NULL CHECK (type IN ('OCULAR', 'SYSTEMIC', 'FAMILY')),
  text       text NOT NULL CHECK (length(btrim(text)) BETWEEN 1 AND 100),
  relation   text CHECK (relation IS NULL OR length(btrim(relation)) BETWEEN 1 AND 40),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user (id),
  deleted_at timestamptz,
  deleted_by uuid REFERENCES app_user (id),
  CONSTRAINT patient_history_family_relation CHECK ((type = 'FAMILY') = (relation IS NOT NULL))
);
CREATE UNIQUE INDEX patient_history_uq
  ON patient_history (patient_id, type, norm_name(text), coalesce(norm_name(relation), ''))
  WHERE deleted_at IS NULL;

CREATE TABLE patient_allergy (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patient (id),
  salt       text CHECK (salt IS NULL OR length(btrim(salt)) BETWEEN 1 AND 100),
  is_nkda    boolean NOT NULL DEFAULT false, -- explicit "no known drug allergy"
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user (id),
  deleted_at timestamptz,
  deleted_by uuid REFERENCES app_user (id),
  CONSTRAINT patient_allergy_salt_xor_nkda CHECK (is_nkda = (salt IS NULL))
);
-- One active row per salt, one active NKDA. (NKDA vs salts exclusivity across
-- rows is enforced by the service under a patient row lock.)
CREATE UNIQUE INDEX patient_allergy_salt_uq ON patient_allergy (patient_id, lower(btrim(salt)))
  WHERE deleted_at IS NULL AND salt IS NOT NULL;
CREATE UNIQUE INDEX patient_allergy_nkda_uq ON patient_allergy (patient_id)
  WHERE deleted_at IS NULL AND is_nkda;

-- ── Visit children (optometrist) ─────────────────────────────────────────
CREATE TABLE visit_complaint (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id      uuid NOT NULL REFERENCES visit (id),
  complaint_id  uuid NOT NULL REFERENCES complaint_master (id),
  -- Site: required for eye-related complaints, absent otherwise (service rule).
  eye           text CHECK (eye IN ('RE', 'LE', 'BE', 'RE>LE', 'LE>RE', 'NA')),
  duration_n    integer NOT NULL CHECK (duration_n BETWEEN 0 AND 1200),
  duration_unit text NOT NULL CHECK (duration_unit IN ('D', 'W', 'M', 'Y')),
  start_date    date NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    uuid REFERENCES app_user (id),
  deleted_at    timestamptz,
  deleted_by    uuid REFERENCES app_user (id)
);
CREATE UNIQUE INDEX visit_complaint_uq ON visit_complaint (visit_id, complaint_id) WHERE deleted_at IS NULL;

-- One record per visit, auto-saved with optimistic locking (version).
CREATE TABLE vision_reading (
  visit_id   uuid PRIMARY KEY REFERENCES visit (id),
  data       jsonb NOT NULL, -- { distance: { unaided: { re, le }, … }, near: { … } }
  version    integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user (id)
);

CREATE TABLE glass_rx (
  visit_id      uuid PRIMARY KEY REFERENCES visit (id), -- one Glass Rx per visit
  re_sph        numeric(5, 2), re_cyl numeric(5, 2), re_axis smallint, re_add numeric(5, 2),
  le_sph        numeric(5, 2), le_cyl numeric(5, 2), le_axis smallint, le_add numeric(5, 2),
  -- Optional manual Near per eye: { re: {sph,cyl,axis} | null, le: … }. Null = AUTO.
  near_override jsonb,
  version       integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    uuid REFERENCES app_user (id)
);

CREATE TABLE iop_reading (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id   uuid NOT NULL REFERENCES visit (id),
  taken_at   timestamptz NOT NULL DEFAULT now(),
  method     text NOT NULL CHECK (length(btrim(method)) BETWEEN 1 AND 40),
  re_iop     numeric(4, 1), le_iop numeric(4, 1),
  re_cct     smallint, le_cct smallint,
  created_by uuid REFERENCES app_user (id),
  deleted_at timestamptz,
  deleted_by uuid REFERENCES app_user (id),
  CONSTRAINT iop_reading_has_value CHECK (re_iop IS NOT NULL OR le_iop IS NOT NULL)
);
CREATE INDEX iop_reading_visit_idx ON iop_reading (visit_id, taken_at);

-- ── Sign-lock backstop ───────────────────────────────────────────────────
-- Any INSERT/UPDATE/DELETE on a visit child table fails once the visit is
-- SIGNED, whatever code path (or psql session) attempts it. SQLSTATE EMR01
-- is mapped to 409 VISIT_SIGNED by the API's error handler.
CREATE FUNCTION reject_write_on_signed_visit() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.visit_id ELSE NEW.visit_id END;
BEGIN
  IF EXISTS (SELECT 1 FROM visit WHERE id = v_id AND status = 'SIGNED')
     OR (TG_OP = 'UPDATE' AND EXISTS (SELECT 1 FROM visit WHERE id = OLD.visit_id AND status = 'SIGNED')) THEN
    RAISE EXCEPTION USING ERRCODE = 'EMR01', MESSAGE = 'Visit is signed; clinical data is read-only';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE TRIGGER visit_complaint_sign_lock BEFORE INSERT OR UPDATE OR DELETE ON visit_complaint
  FOR EACH ROW EXECUTE FUNCTION reject_write_on_signed_visit();
CREATE TRIGGER vision_reading_sign_lock BEFORE INSERT OR UPDATE OR DELETE ON vision_reading
  FOR EACH ROW EXECUTE FUNCTION reject_write_on_signed_visit();
CREATE TRIGGER glass_rx_sign_lock BEFORE INSERT OR UPDATE OR DELETE ON glass_rx
  FOR EACH ROW EXECUTE FUNCTION reject_write_on_signed_visit();
CREATE TRIGGER iop_reading_sign_lock BEFORE INSERT OR UPDATE OR DELETE ON iop_reading
  FOR EACH ROW EXECUTE FUNCTION reject_write_on_signed_visit();
