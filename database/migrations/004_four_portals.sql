-- Original migrations remain unchanged. Use a fresh core_banking_v2 database.
ALTER TABLE users ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE accounts ADD COLUMN system_account BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE account_holders ADD COLUMN membership_approved BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE account_holders SET membership_approved=TRUE WHERE holder_type='PRIMARY';
CREATE TABLE kyc_documents (
 document_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 customer_id BIGINT NOT NULL REFERENCES customers(customer_id),
 kind TEXT NOT NULL CHECK(kind IN ('IDENTITY','ADDRESS')),
 filename TEXT NOT NULL, media_type TEXT NOT NULL CHECK(media_type IN ('image/png','image/jpeg','application/pdf')),
 content BYTEA NOT NULL CHECK(octet_length(content) BETWEEN 1 AND 2097152),
 sha256 TEXT NOT NULL, current_version BOOLEAN NOT NULL DEFAULT TRUE,
 review_status TEXT NOT NULL DEFAULT 'PENDING' CHECK(review_status IN ('PENDING','REVIEWED','INVALID')),
 reviewed_by BIGINT REFERENCES users(user_id), review_note TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX kyc_one_current_kind ON kyc_documents(customer_id,kind) WHERE current_version;
CREATE TABLE workflow_requests (
 request_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 kind TEXT NOT NULL CHECK(kind IN ('KYC','ACCOUNT','JOINT','PERMISSION','CLOSURE','DEPOSIT','WITHDRAWAL')),
 customer_id BIGINT REFERENCES customers(customer_id), account_id BIGINT REFERENCES accounts(account_id),
 created_by BIGINT NOT NULL REFERENCES users(user_id),
 amount NUMERIC(19,4) CHECK(amount>0), details JSONB NOT NULL DEFAULT '{}',
 status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK(status IN ('SUBMITTED','RECOMMENDED','CHANGES_REQUIRED','APPROVED','REJECTED')),
 assigned_to BIGINT REFERENCES users(user_id), reviewed_by BIGINT REFERENCES users(user_id),
 review_note TEXT, decided_by BIGINT REFERENCES users(user_id), decision_note TEXT,
 transaction_id UUID REFERENCES transactions(transaction_id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX workflow_open_unique ON workflow_requests(kind,COALESCE(account_id,0),COALESCE(customer_id,0)) WHERE status IN ('SUBMITTED','RECOMMENDED') AND kind NOT IN ('DEPOSIT','WITHDRAWAL');
CREATE TABLE notifications (
 notification_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id BIGINT NOT NULL REFERENCES users(user_id), message TEXT NOT NULL,
 read_at TIMESTAMPTZ,created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE beneficiaries (
 beneficiary_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 customer_id BIGINT NOT NULL REFERENCES customers(customer_id), account_id BIGINT NOT NULL REFERENCES accounts(account_id),
 nickname VARCHAR(100) NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),UNIQUE(customer_id,account_id)
);
CREATE TABLE support_tickets (
 ticket_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 customer_id BIGINT NOT NULL REFERENCES customers(customer_id), subject VARCHAR(150) NOT NULL,
 status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN','RESOLVED')),
 assigned_to BIGINT REFERENCES users(user_id),created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE ticket_messages (
 message_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,ticket_id BIGINT NOT NULL REFERENCES support_tickets(ticket_id),
 author_id BIGINT NOT NULL REFERENCES users(user_id),message TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE audit_events (
 audit_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,actor_user_id BIGINT NOT NULL REFERENCES users(user_id),
 action TEXT NOT NULL,entity_type TEXT NOT NULL,entity_id TEXT NOT NULL,reason TEXT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE app_settings (key TEXT PRIMARY KEY,value NUMERIC(19,4) NOT NULL CHECK(value>0));
INSERT INTO app_settings VALUES('transfer_limit',100000),('cash_limit',1000000);
-- A cash-clearing ledger account balances fictional cash postings. It is never selectable by customers.
ALTER TABLE accounts DROP CONSTRAINT accounts_current_balance_check;
ALTER TABLE accounts DROP CONSTRAINT accounts_available_balance_check;
ALTER TABLE accounts ADD CONSTRAINT accounts_nonnegative CHECK(system_account OR (current_balance>=0 AND available_balance>=0));
INSERT INTO accounts(account_number,account_type,status,system_account) VALUES('SYSTEM-CASH-CLEARING','CURRENT','ACTIVE',TRUE);
CREATE INDEX workflow_status_idx ON workflow_requests(status,created_at);
CREATE INDEX notifications_user_idx ON notifications(user_id,created_at);
CREATE INDEX audit_created_idx ON audit_events(created_at);
-- Import pending account requests into the new queue. No existing balances change.
INSERT INTO workflow_requests(kind,customer_id,account_id,created_by)
SELECT 'ACCOUNT',c.customer_id,a.account_id,c.user_id FROM accounts a
JOIN account_holders h ON h.account_id=a.account_id AND h.holder_type='PRIMARY'
JOIN customers c ON c.customer_id=h.customer_id WHERE a.status='PENDING';
-- Previously verified customers need evidence in v2. Existing accounts remain recorded;
-- pending KYC prevents outbound transfers until document review completes.
UPDATE customers SET kyc_status='PENDING',updated_at=now() WHERE kyc_status='VERIFIED';
-- Preserve posted ledger and audit history even if an application defect tries to edit it.
CREATE FUNCTION block_history_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Posted history is immutable'; END $$;
CREATE TRIGGER protect_transactions BEFORE UPDATE OR DELETE ON transactions FOR EACH ROW EXECUTE FUNCTION block_history_change();
CREATE TRIGGER protect_entries BEFORE UPDATE OR DELETE ON transaction_entries FOR EACH ROW EXECUTE FUNCTION block_history_change();
CREATE TRIGGER protect_audit BEFORE UPDATE OR DELETE ON audit_events FOR EACH ROW EXECUTE FUNCTION block_history_change();

CREATE UNIQUE INDEX cash_receipt_unique ON workflow_requests((details->>'receipt')) WHERE kind IN ('DEPOSIT','WITHDRAWAL');
