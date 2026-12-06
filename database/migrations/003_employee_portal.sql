-- Employee identities and a review trail. Customer requests remain in the
-- original customers/accounts tables; no replicated portal data is created.
CREATE TABLE employees (
  employee_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL UNIQUE REFERENCES users(user_id),
  first_name VARCHAR(100) NOT NULL,
  last_name VARCHAR(100) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE review_audit (
  audit_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id BIGINT NOT NULL REFERENCES users(user_id),
  entity_type TEXT NOT NULL CHECK(entity_type IN ('CUSTOMER','ACCOUNT')),
  entity_id BIGINT NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('VERIFY_KYC','REJECT_KYC','ACTIVATE_ACCOUNT')),
  previous_status TEXT NOT NULL,
  new_status TEXT NOT NULL,
  reason VARCHAR(500) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX review_audit_entity_idx ON review_audit(entity_type,entity_id,created_at DESC);
