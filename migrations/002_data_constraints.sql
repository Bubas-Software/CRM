ALTER TABLE users ADD CONSTRAINT users_password_required_for_access
  CHECK ((status = 'invited' AND password_hash IS NULL) OR
    (status IN ('active', 'disabled') AND password_hash IS NOT NULL));

ALTER TABLE records ADD CONSTRAINT records_amount_only_for_leads
  CHECK (kind = 'leads' OR signature_amount IS NULL);
