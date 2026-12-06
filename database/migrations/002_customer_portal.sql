-- Additive upgrade: retains all existing core tables and records.
CREATE UNIQUE INDEX users_email_lower_unique ON users (lower(email));
ALTER TABLE account_holders ADD COLUMN can_transfer BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX account_holders_customer_idx ON account_holders(customer_id);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(user_id),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions(user_id);
CREATE TABLE joint_invitations (
  invitation_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id BIGINT NOT NULL REFERENCES accounts(account_id),
  invited_by BIGINT NOT NULL REFERENCES customers(customer_id),
  invited_customer_id BIGINT NOT NULL REFERENCES customers(customer_id),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','DECLINED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at TIMESTAMPTZ,
  UNIQUE(account_id, invited_customer_id),
  CHECK(invited_by <> invited_customer_id)
);
CREATE TABLE transactions (
  transaction_id UUID PRIMARY KEY,
  initiated_by_user_id BIGINT NOT NULL REFERENCES users(user_id),
  idempotency_key UUID NOT NULL,
  source_account_id BIGINT NOT NULL REFERENCES accounts(account_id),
  destination_account_id BIGINT NOT NULL REFERENCES accounts(account_id),
  amount NUMERIC(19,4) NOT NULL CHECK(amount > 0),
  currency_code CHAR(3) NOT NULL,
  description VARCHAR(200) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(initiated_by_user_id, idempotency_key),
  CHECK(source_account_id <> destination_account_id)
);
CREATE TABLE transaction_entries (
  entry_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transaction_id UUID NOT NULL REFERENCES transactions(transaction_id),
  account_id BIGINT NOT NULL REFERENCES accounts(account_id),
  entry_type TEXT NOT NULL CHECK(entry_type IN ('DEBIT','CREDIT')),
  amount NUMERIC(19,4) NOT NULL CHECK(amount > 0),
  UNIQUE(transaction_id, entry_type)
);
CREATE INDEX transaction_entries_account_idx ON transaction_entries(account_id);
