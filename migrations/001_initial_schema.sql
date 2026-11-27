CREATE TABLE companies (
  id uuid PRIMARY KEY,
  name varchar(150) NOT NULL,
  slug varchar(80) NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES companies(id),
  email varchar(254) NOT NULL,
  name varchar(150) NOT NULL,
  password_hash text,
  role varchar(16) NOT NULL CHECK (role IN ('admin', 'member')),
  status varchar(16) NOT NULL CHECK (status IN ('invited', 'active', 'disabled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, company_id),
  CHECK ((status = 'invited' AND password_hash IS NULL) OR status <> 'invited')
);
CREATE UNIQUE INDEX users_company_email ON users(company_id, email);
CREATE INDEX users_active_company ON users(company_id, status);

CREATE TABLE access_requests (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES companies(id),
  name varchar(150) NOT NULL,
  email varchar(254) NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  activation_token_hash bytea UNIQUE,
  activation_expires_at timestamptz,
  provisioned_user_id uuid,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (provisioned_user_id, company_id) REFERENCES users(id, company_id),
  FOREIGN KEY (reviewed_by, company_id) REFERENCES users(id, company_id),
  CHECK (status <> 'approved' OR provisioned_user_id IS NOT NULL),
  CHECK ((activation_token_hash IS NULL) = (activation_expires_at IS NULL))
);
CREATE UNIQUE INDEX access_requests_pending_email
  ON access_requests(company_id, email) WHERE status = 'pending';
CREATE UNIQUE INDEX access_requests_approved_user
  ON access_requests(company_id, provisioned_user_id) WHERE provisioned_user_id IS NOT NULL;
CREATE INDEX access_requests_company_created ON access_requests(company_id, created_at DESC);

CREATE TABLE sessions (
  token_hash bytea PRIMARY KEY,
  user_id uuid NOT NULL,
  company_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id, company_id) REFERENCES users(id, company_id) ON DELETE CASCADE
);
CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE TABLE records (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES companies(id),
  kind varchar(24) NOT NULL CHECK (kind IN ('leads', 'calendar', 'production', 'performance', 'goals', 'weekly')),
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  signature_amount numeric(14, 2) CHECK (signature_amount IS NULL OR signature_amount >= 0),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  FOREIGN KEY (created_by, company_id) REFERENCES users(id, company_id),
  FOREIGN KEY (updated_by, company_id) REFERENCES users(id, company_id)
);
CREATE INDEX records_company_kind_created ON records(company_id, kind, created_at DESC)
  WHERE archived_at IS NULL;
CREATE UNIQUE INDEX records_one_goal_per_month ON records(company_id, (data ->> 'month'))
  WHERE kind = 'goals' AND archived_at IS NULL;
CREATE UNIQUE INDEX records_one_weekly_review_per_week ON records(company_id, (data ->> 'A'))
  WHERE kind = 'weekly' AND archived_at IS NULL;
