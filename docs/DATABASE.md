# Database map

Recommended database: `core_banking_v3`. Your old `core_banking` stays untouched when you use this new name. Do not manually drop tables to reset a migration. Use a new empty database for a clean run.

| Table | Purpose | Main relationships |
|---|---|---|
| roles | CUSTOMER, EMPLOYEE, MANAGER, ADMIN | users.role_id |
| users | Login identity, salted hash, status, forced password change | roles; customer or staff profile |
| customers | Customer number, personal details and KYC state | one user per customer |
| employees | Staff names (employee, manager and admin profiles) | one staff profile per user |
| accounts | Account number, type, balances, status; hidden cash-clearing account | account_holders and transactions |
| account_holders | Many-to-many customer membership; primary/joint; transfer permission and approval | customers ↔ accounts |
| sessions | Hashed session tokens and expiry | users |
| joint_invitations | Sender, recipient, account and acceptance | customers and accounts |
| kyc_documents | Private 2 MB maximum PDF/PNG/JPEG bytes, hash, proof type, versions and review | customers; reviewer users |
| workflow_requests | KYC/account/joint/permission/closure/cash workflow state, consents, review, assignment and decision | users, customers, accounts, transactions |
| transactions | Posted transfer/cash references, amount and idempotency key | source/destination accounts, initiating user |
| transaction_entries | Immutable debit and credit legs | transactions and accounts |
| beneficiaries | Customer-owned saved internal destinations | customers and accounts |
| notifications | Persisted messages and read status | users |
| support_tickets | Customer support topic, status and assignment | customers and employee users |
| ticket_messages | Thread replies with authors | tickets and users |
| audit_events | Immutable actor/action/entity/reason history | users |
| review_audit | Preserved v1 review records; v2/v3 use audit_events | legacy actor and customer/account ID |
| app_settings | Per-transfer and cash-request amount limits | server-validated settings |
| branches | Branch code/name/address/status; staff and account scope | customers, accounts, employees, requests, loans |
| cards | Demonstration card reference and active/blocked state | accounts, customers, workflow_requests |
| loans | Type/principal, offered terms, acceptance/disbursement and principal remaining | customers, accounts, branches, requests |
| loan_installments | Monthly schedule, principal/interest components, due status and payment references | loans and transactions |
| schema_migrations | Migration filenames, checksums, timestamps | migration runner |

```mermaid
flowchart TD
  U[Users] --> C[Customers]
  U --> E[Staff profiles]
  C --> H[Account holders]
  H --> A[Accounts]
  C --> D[KYC documents]
  C --> W[Workflow requests]
  E --> W
  W --> A
  A --> T[Transactions and entries]
```

The diagram shows the original core domain only. Version 3 adds branch ownership and loans as listed above and below. Sessions, support, notifications and audit reference users or their related records as listed above.

## Read-only inventory queries

```sql
SELECT current_database();
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'public' ORDER BY table_name;
SELECT name, applied_at FROM schema_migrations ORDER BY name;
SELECT kind, status, count(*) FROM workflow_requests GROUP BY kind, status ORDER BY kind, status;
```

## State changes

- KYC request: SUBMITTED → employee RECOMMENDED → manager APPROVED/REJECTED. Employee may return CHANGES_REQUIRED. Customer replaces evidence and submits a new request. Old documents remain versioned.
- Account request: same review chain; approval activates the account and approves pending joint membership. Rejection closes the unfunded request. Return-for-correction supports resubmission.
- Active joint invitation: recipient accepts → JOINT workflow request → employee → manager → new view-only holder.
- Permission: primary submits consent → joint holder consents → employee → manager → permission changes.
- Closure: all holders consent → employee → manager → zero-balance account with no open loan closes and active cards are blocked.
- Cash: employee records request already marked RECOMMENDED → different-role manager approves/rejects. Only approval posts a balanced ledger transaction. Repeated approval returns conflict.

## Amounts and histories

Amounts use NUMERIC(19,4) in PostgreSQL; customer input allows two decimal places. SQL performs balance arithmetic. JavaScript numbers are used only for formatting and zero comparisons, not money posting arithmetic. Every posted internal/cash transaction produces one DEBIT and one CREDIT entry. Cash uses the hidden clearing account, which may be negative to represent fictional physical cash entering customer accounts.

The app has no balance-edit endpoint. History tables reject UPDATE and DELETE through database triggers. This is not a full general ledger or reconciliation system. The optional seed inserts clearly identified fixture balances; they are not deposits or evidence of cash received.

## Documents and cloud

The demo keeps document bytes in PostgreSQL BYTEA to give atomic version metadata and shared persistence with no container filesystem dependency. All access is authenticated and ownership/role checked; API responses containing bytes use attachment download and no-store caching. Images/PDFs are signature checked and limited to 2 MB, but are not malware-scanned or verified by an identity service. Database backups include these documents. For larger real systems, private object storage plus scanning and stricter retention policy would be a separate implementation.

## Migration behavior

001–003 match the uploaded project. 004 is additive except for deliberate policy changes: existing VERIFIED KYC becomes PENDING for document-backed review, account balance checks allow the hidden clearing account, and immutable-history triggers are installed. Pending accounts enter the workflow queue. No old user/account/balance records are deleted. Using a fresh v3 database avoids mixing this policy with old fixture approvals.

The migration runner takes an advisory lock, applies each file transactionally, and records its normalized checksum. Do not edit an applied SQL file; add a new migration instead.

## Version 3: branch and loan relationships

```mermaid
flowchart TD
  B[Branches] --> S[Staff assignments]
  B --> A[Accounts]
  B --> C[Customer home branch]
  C --> L[Loans]
  A --> L
  L --> I[Monthly installments]
  I --> T[Payment transactions]
  A --> D[Demo cards]
```

Migration 005 adds four tables, branch foreign keys and a hidden SYSTEM-LOAN-CLEARING account. There are 24 tables including schema_migrations. It preserves migrations 001–004 and maps pre-branch data to the seeded Main Branch. Admin profiles have no branch restriction. Loan and cash clearing accounts are excluded from customer transfers and beneficiaries.

ADDRESS_CHANGE stores its new proof in kyc_documents as a non-current version. Approval switches the current ADDRESS proof and customer address atomically; it does not allow Profile to bypass review. CARD_BLOCK writes a completed workflow immediately. Loan applications reuse workflow_requests(kind=LOAN); loan_installments points to existing transactions for each paid EMI, so no separate repayment or cheque-book table is needed.

Loan disbursement credits the individual customer account and debits the system loan-clearing account. EMI payment reverses funds toward that system account and reduces outstanding principal by the installment principal component. Interest is separately visible on the schedule; the clearing account is a demo mechanism, not a full bank accounting/interest-recognition ledger.
