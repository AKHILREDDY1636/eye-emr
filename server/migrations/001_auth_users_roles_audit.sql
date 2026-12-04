-- 001 · Step 1 platform: roles, users, audit log.
-- Later steps add their own tables in new numbered files; never edit this one
-- after it has been applied anywhere.

-- Roles are fixed by the assessment, so they are reference data created here
-- rather than by the seed. app_user.role_code references them, so a typo in a
-- seed file is rejected by the database.
CREATE TABLE role (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z_]+$'),
  name text NOT NULL,
  sort smallint NOT NULL
);

INSERT INTO role (code, name, sort) VALUES
  ('FRONT_OFFICE', 'Front office', 1),
  ('OPTOMETRIST',  'Optometrist',  2),
  ('DOCTOR',       'Doctor',       3),
  ('COUNSELOR',    'Counselor',    4),
  ('BILLING',      'Billing',      5),
  ('ADMIN',        'Admin',        6);

CREATE TABLE app_user (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Stored lower-case so logins are case-insensitive and unique ignoring case.
  username      text NOT NULL UNIQUE
                CHECK (username = lower(username) AND username ~ '^[a-z0-9._-]{3,50}$'),
  full_name     text NOT NULL CHECK (length(btrim(full_name)) > 0),
  role_code     text NOT NULL REFERENCES role (code),
  -- bcrypt hash only. The plain password is never stored or logged.
  password_hash text NOT NULL CHECK (password_hash LIKE '$2%'),
  is_active     boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    uuid REFERENCES app_user (id),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    uuid REFERENCES app_user (id),
  deleted_at    timestamptz -- soft delete: rows are never physically removed
);

CREATE INDEX app_user_role_idx ON app_user (role_code) WHERE deleted_at IS NULL;

-- Who did what, when, with before/after snapshots for clinical and money
-- records. Written in the SAME transaction as the change it describes.
CREATE TABLE audit_log (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at         timestamptz NOT NULL DEFAULT now(),
  user_id    uuid REFERENCES app_user (id), -- null for system actions (seed) and failed logins
  action     text NOT NULL,
  entity     text NOT NULL,
  entity_id  text,
  before     jsonb,
  after      jsonb,
  request_id text
);

CREATE INDEX audit_log_entity_idx ON audit_log (entity, entity_id, at DESC);
CREATE INDEX audit_log_user_idx   ON audit_log (user_id, at DESC);

-- Append-only: the database itself refuses UPDATE, DELETE and TRUNCATE, so
-- the audit trail cannot be rewritten even by a buggy code path.
CREATE FUNCTION audit_log_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only (% not allowed)', TG_OP;
END;
$$;

CREATE TRIGGER audit_log_no_update_delete
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();

CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only();
