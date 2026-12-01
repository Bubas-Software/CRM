CREATE TABLE mcp_api_tokens (
  id uuid PRIMARY KEY,
  name varchar(80) NOT NULL,
  token_hash bytea NOT NULL UNIQUE,
  scopes text[] NOT NULL CHECK (
    scopes @> ARRAY['crm:read']::text[]
    AND scopes <@ ARRAY['crm:read', 'crm:write']::text[]
  ),
  user_id uuid NOT NULL,
  company_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  FOREIGN KEY (user_id, company_id) REFERENCES users(id, company_id) ON DELETE CASCADE
);

CREATE INDEX mcp_api_tokens_user ON mcp_api_tokens(user_id, company_id, revoked_at);
CREATE INDEX mcp_api_tokens_expiry ON mcp_api_tokens(expires_at);
