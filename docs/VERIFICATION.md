# Version 3 verification

## Completed

- **40 test results passed, zero failed**, using isolated PGlite PostgreSQL engines (Node's count includes parent-suite results).
- Migration 005 applies after 001–004 and migration reruns are idempotent. Earlier four migration files remain unchanged.
- Existing customer/KYC/account/joint/transfer/cash/support/admin tests pass after enforcing address-change requests.
- Staff branch filtering for lists, detail endpoints, decisions, cash operations, reports and assignments; staff reassignment ends sessions.
- Internal beneficiaries and transfers work across branches. Unknown/external destinations are rejected.
- Card approval creates demo records; blocking is immediate, owner/branch checked and safe to retry.
- Address proof must be reviewed before recommendation; approval switches address/proof; rejection preserves the old address; direct Profile bypass is blocked.
- Loan application, rate/term validation, approval offer, customer acceptance, disbursement, monthly schedule and final closure.
- Duplicate disbursement rejected; installment retry returns existing transaction; later installments cannot skip earlier ones.
- A forced ledger failure after loan-account debit rolls back both financial and repayment state. Transfer rollback tests remain included.
- Open loan blocks account closure and joint-account conversion.
- EMI arithmetic uses exact integer paise. Tests cover zero interest, reducing balance, month-end dates, principal conservation, maximum-range cases and rejection of non-amortizing terms at paise precision.
- HTTP-backed JSDOM: **43 screens** (12 customer, 10 employee, 12 manager, 9 admin), no JavaScript runtime errors.
- UI forms exercised: customer support, loan application, employee recommendation, manager interest/term approval, customer acceptance, disbursement, EMI payment and branch creation.
- JavaScript syntax, YAML parsing, package/lockfile matching and ZIP contents checked. No `.env`, node_modules or database data is packaged.

## Still requires laptop/cloud verification

- Real browser visual layout, mobile behavior and file-selection interaction. JSDOM is not a visual screenshot test.
- Native PostgreSQL multi-connection concurrency. PGlite tests serialize database connections. The README provides a real `_test` database command; CI has PostgreSQL 18 when run in a GitHub repository.
- Windows online npm dependency download. Matching existing dependencies were used here because registry access is restricted.
- Docker build/run, Compose and Kubernetes deployment. These runtimes are not available here; their files are templates, not evidence of a successful deployment.
- Azure configuration, HTTPS, managed PostgreSQL TLS/networking, backups and restores.
- No current registry vulnerability audit was completed in this build environment.

This is a fictional educational application. Card references are not payment cards; loan eligibility is simplified; EMIs are manually paid scheduled amounts. No real identity verification, credit scoring, external payments, automatic collections or production-bank compliance is claimed.


## Version 3.0.1 KYC guidance and queue correction

All 40 existing automated test results pass. A DOM regression check reproduced the old invalid All selection in both employee and manager queues, verified the corrected selection and default values, and verified All/SUBMITTED requests are sent. A separate real HTTP + jsdom flow registered a customer, uploaded two fictional proofs, saved both employee document reviews through the UI, checked customer proof notes before recommendation, filtered manager All, confirmed SUBMITTED has no manager approval form, saved the employee KYC recommendation, approved KYC as manager, checked VERIFIED and both decision notes as customer, and recommended/approved the account to ACTIVE. No database schema, authorization or approval sequencing changed. These are functional DOM checks, not native Windows browser visual verification.
