CREATE TABLE branches (
 branch_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 branch_code VARCHAR(20) NOT NULL UNIQUE,
 branch_name VARCHAR(120) NOT NULL,
 address TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','INACTIVE')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO branches(branch_code,branch_name,address) VALUES('MAIN','Main Branch','Fictional main branch address');
ALTER TABLE customers ADD COLUMN branch_id BIGINT NOT NULL DEFAULT 1 REFERENCES branches(branch_id);
ALTER TABLE accounts ADD COLUMN branch_id BIGINT NOT NULL DEFAULT 1 REFERENCES branches(branch_id);
ALTER TABLE employees ADD COLUMN branch_id BIGINT DEFAULT 1 REFERENCES branches(branch_id);
UPDATE employees SET branch_id=NULL WHERE user_id IN (SELECT u.user_id FROM users u JOIN roles r USING(role_id) WHERE role_name='ADMIN');
ALTER TABLE workflow_requests ADD COLUMN branch_id BIGINT NOT NULL DEFAULT 1 REFERENCES branches(branch_id);
ALTER TABLE audit_events ADD COLUMN branch_id BIGINT REFERENCES branches(branch_id);
ALTER TABLE workflow_requests DROP CONSTRAINT workflow_requests_kind_check;
ALTER TABLE workflow_requests ADD CONSTRAINT workflow_requests_kind_check CHECK(kind IN ('KYC','ACCOUNT','JOINT','PERMISSION','CLOSURE','DEPOSIT','WITHDRAWAL','CARD_REQUEST','CARD_BLOCK','ADDRESS_CHANGE','LOAN'));
DROP INDEX workflow_open_unique;
CREATE UNIQUE INDEX workflow_open_unique ON workflow_requests(kind,COALESCE(account_id,0),COALESCE(customer_id,0)) WHERE status IN ('SUBMITTED','RECOMMENDED') AND kind NOT IN ('DEPOSIT','WITHDRAWAL','CARD_BLOCK','LOAN');
CREATE TABLE cards (
 card_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 card_reference TEXT NOT NULL UNIQUE,
 account_id BIGINT NOT NULL REFERENCES accounts(account_id),
 customer_id BIGINT NOT NULL REFERENCES customers(customer_id),
 status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','BLOCKED')),
 issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),blocked_at TIMESTAMPTZ,block_reason TEXT,
 request_id BIGINT NOT NULL UNIQUE REFERENCES workflow_requests(request_id)
);
CREATE UNIQUE INDEX card_one_active ON cards(account_id,customer_id) WHERE status='ACTIVE';
CREATE TABLE loans (
 loan_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 request_id BIGINT NOT NULL UNIQUE REFERENCES workflow_requests(request_id),
 customer_id BIGINT NOT NULL REFERENCES customers(customer_id),
 account_id BIGINT NOT NULL REFERENCES accounts(account_id),
 branch_id BIGINT NOT NULL REFERENCES branches(branch_id),
 loan_type TEXT NOT NULL CHECK(loan_type IN ('PERSONAL','EDUCATION','HOME','VEHICLE','BUSINESS','OTHER')),
 principal NUMERIC(19,2) NOT NULL CHECK(principal BETWEEN 1000 AND 10000000),
 annual_rate NUMERIC(5,2) CHECK(annual_rate BETWEEN 0 AND 36),
 term_months INTEGER CHECK(term_months BETWEEN 1 AND 360),
 emi NUMERIC(19,2),total_interest NUMERIC(19,2),
 outstanding_principal NUMERIC(19,2) NOT NULL DEFAULT 0 CHECK(outstanding_principal>=0),
 status TEXT NOT NULL DEFAULT 'APPLIED' CHECK(status IN ('APPLIED','APPROVED','ACCEPTED','ACTIVE','REJECTED','CLOSED')),
 accepted_at TIMESTAMPTZ,disbursed_at TIMESTAMPTZ,closed_at TIMESTAMPTZ,
 disbursement_transaction_id UUID UNIQUE REFERENCES transactions(transaction_id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_open_loan_per_account ON loans(account_id) WHERE status IN ('APPLIED','APPROVED','ACCEPTED','ACTIVE');
CREATE TABLE loan_installments (
 installment_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 loan_id BIGINT NOT NULL REFERENCES loans(loan_id),
 installment_number INTEGER NOT NULL,
 due_date DATE NOT NULL,principal_component NUMERIC(19,2) NOT NULL CHECK(principal_component>0),
 interest_component NUMERIC(19,2) NOT NULL CHECK(interest_component>=0),
 amount NUMERIC(19,2) NOT NULL CHECK(amount=principal_component+interest_component),
 closing_principal NUMERIC(19,2) NOT NULL CHECK(closing_principal>=0),
 status TEXT NOT NULL DEFAULT 'UNPAID' CHECK(status IN ('UNPAID','PAID')),
 paid_at TIMESTAMPTZ,payment_transaction_id UUID UNIQUE REFERENCES transactions(transaction_id),
 UNIQUE(loan_id,installment_number)
);
INSERT INTO accounts(account_number,account_type,status,system_account) VALUES('SYSTEM-LOAN-CLEARING','CURRENT','ACTIVE',TRUE);
CREATE INDEX customers_branch_idx ON customers(branch_id);
CREATE INDEX accounts_branch_idx ON accounts(branch_id);
CREATE INDEX workflow_branch_idx ON workflow_requests(branch_id,status);
CREATE INDEX loans_branch_idx ON loans(branch_id,status);
CREATE INDEX installments_due_idx ON loan_installments(due_date) WHERE status='UNPAID';
