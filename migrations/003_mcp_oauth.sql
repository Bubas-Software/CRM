CREATE TABLE mcp_oauth_clients (
  client_id varchar(160) PRIMARY KEY,
  client_name varchar(120) NOT NULL,
  redirect_uris jsonb NOT NULL CHECK (jsonb_typeof(redirect_uris) = 'array'),
  grant_types jsonb NOT NULL CHECK (jsonb_typeof(grant_types) = 'array'),
  response_types jsonb NOT NULL CHECK (jsonb_typeof(response_types) = 'array'),
  token_endpoint_auth_method varchar(16) NOT NULL CHECK (token_endpoint_auth_method = 'none'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE mcp_oauth_flows (
  id uuid PRIMARY KEY,
  csrf_token_hash bytea NOT NULL UNIQUE,
  client_id varchar(160) NOT NULL REFERENCES mcp_oauth_clients(client_id) ON DELETE CASCADE,
  redirect_uri text NOT NULL,
  state text NOT NULL,
  code_challenge varchar(128) NOT NULL,
  scopes text[] NOT NULL,
  resource text NOT NULL,
  user_id uuid,
  company_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  FOREIGN KEY (user_id, company_id) REFERENCES users(id, company_id)
);
CREATE INDEX mcp_oauth_flows_expiry ON mcp_oauth_flows(expires_at);

CREATE TABLE mcp_oauth_codes (
  code_hash bytea PRIMARY KEY,
  client_id varchar(160) NOT NULL REFERENCES mcp_oauth_clients(client_id) ON DELETE CASCADE,
  redirect_uri text NOT NULL,
  code_challenge varchar(128) NOT NULL,
  scopes text[] NOT NULL,
  resource text NOT NULL,
  user_id uuid NOT NULL,
  company_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  FOREIGN KEY (user_id, company_id) REFERENCES users(id, company_id) ON DELETE CASCADE
);
CREATE INDEX mcp_oauth_codes_expiry ON mcp_oauth_codes(expires_at);

CREATE TABLE mcp_oauth_tokens (
  access_token_hash bytea PRIMARY KEY,
  refresh_token_hash bytea UNIQUE,
  client_id varchar(160) NOT NULL REFERENCES mcp_oauth_clients(client_id) ON DELETE CASCADE,
  scopes text[] NOT NULL,
  resource text NOT NULL,
  user_id uuid NOT NULL,
  company_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  access_expires_at timestamptz NOT NULL,
  refresh_expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_used_at timestamptz,
  FOREIGN KEY (user_id, company_id) REFERENCES users(id, company_id) ON DELETE CASCADE
);
CREATE INDEX mcp_oauth_tokens_user ON mcp_oauth_tokens(user_id, company_id, revoked_at);
CREATE INDEX mcp_oauth_tokens_expiry ON mcp_oauth_tokens(access_expires_at, refresh_expires_at);

CREATE TABLE mcp_audit_events (
  id bigserial PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES companies(id),
  actor_user_id uuid NOT NULL,
  client_id varchar(160) NOT NULL,
  tool_name varchar(80) NOT NULL,
  target_record_id uuid,
  result_count integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (actor_user_id, company_id) REFERENCES users(id, company_id) ON DELETE CASCADE
);
CREATE INDEX mcp_audit_events_company_created ON mcp_audit_events(company_id, created_at DESC);
