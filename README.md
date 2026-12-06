# Core Banking System

A full-stack educational banking application with a REST API, a PostgreSQL database and four role-specific web portals. The system models branch-level banking operations, multi-stage approvals, internal money transfers, account servicing and loan repayment workflows.

**Version:** 3.0.1 | **Runtime:** Node.js 22+ | **Database:** PostgreSQL

> This is a fictional banking simulation for learning and demonstration. It does not process real payments, issue real cards or perform real identity verification. Do not enter real personal or financial information.

## Features

| Module | Capabilities |
| --- | --- |
| Customer onboarding | Registration, fictional KYC document uploads, review and approval |
| Account management | Savings/current accounts, joint accounts, holder consent, balances, statements, freeze and closure workflows |
| Transactions | Internal cross-branch transfers, beneficiaries, cash deposit/withdrawal approval and transaction entries |
| Branch operations | Branch-scoped staff access, branch assignment and bank-wide administrative reporting |
| Banking services | Demo card requests and blocking, address changes with proof review, account closure |
| Loans | Application, employee recommendation, manager-approved rate and term, customer acceptance, disbursement and scheduled EMI payments |
| Customer support | Support tickets, replies and notifications |
| Access control | Separate portal sessions, role and branch checks, password hashing and staff account management |

## Technology stack

| Layer | Technology |
| --- | --- |
| Frontend | HTML, CSS, vanilla JavaScript |
| Backend | Node.js, Express 5, REST APIs |
| Database | PostgreSQL, SQL migrations, `pg` connection pooling |
| Security mechanisms | Node.js `crypto` (scrypt password hashing), Helmet, rate limiting, session cookies |
| Testing | Node.js test runner, PGlite, optional native PostgreSQL |
| DevOps | Docker, Docker Compose, Kubernetes manifests, GitHub Actions |

## Architecture

```mermaid
flowchart TD
    C[Customer portal] --> API[Express REST API]
    E[Employee portal] --> API
    M[Manager portal] --> API
    A[Admin portal] --> API
    API --> S[Authentication and access checks]
    S --> W[Banking workflows and transaction logic]
    W --> DB[(PostgreSQL)]
    MIG[SQL migrations] --> DB
```

A single Express application serves all four web portals and API routes. Business records, documents and sessions are stored in PostgreSQL. Database transactions group related financial updates; the loan calculator uses integer-paise arithmetic to avoid floating-point rounding errors.

### Four portals

| Portal | Local URL | Responsibilities |
| --- | --- | --- |
| Customer | http://localhost:3000/customer/ | Own accounts, KYC, transfers, service requests and loans |
| Employee | http://localhost:3000/employee/ | Assigned-branch customer records and request review |
| Manager | http://localhost:3000/manager/ | Assigned-branch approval, loan disbursement and reports |
| Admin | http://localhost:3000/admin/ | Bank-wide branches, staff, settings and reporting |

### Example loan workflow

```mermaid
stateDiagram-v2
    [*] --> APPLIED
    APPLIED --> APPROVED: Employee review and manager approval
    APPLIED --> REJECTED: Manager rejects
    APPROVED --> ACCEPTED: Customer accepts offer
    ACCEPTED --> ACTIVE: Manager disburses
    ACTIVE --> CLOSED: Final scheduled EMI paid
```

Loans use reducing-balance EMI calculations with integer-paise rounding, ordered manual payments and a final installment adjustment. Transfers, disbursements and repayments use database transactions; retry handling and rollback scenarios are covered by tests. External bank transfers and automatic EMI collections are not implemented.

## Repository structure

```text
core-banking-api/
├── .github/workflows/      # CI pipeline
├── database/migrations/    # Six numbered SQL migration files
├── deploy/k8s/             # Kubernetes deployment templates
├── docs/                   # Database, testing and deployment guides
├── public/                 # HTML, CSS and browser JavaScript
├── samples/                # Fictional identity/address proof images
├── src/                    # API, business logic and database utilities
├── test/                   # Automated tests and fixtures
├── .dockerignore
├── .env.example
├── .gitignore
├── compose.yaml
├── Dockerfile
├── package.json
├── package-lock.json
├── README.md
└── UPGRADE-V3.0.1.txt
```

## Getting started (local installation)

### Prerequisites

- Node.js 22 or later (the CI and Docker configurations use Node.js 24)
- npm
- PostgreSQL and a local PostgreSQL user with database access (pgAdmin is optional)
- Git

Clone this repository using the HTTPS URL shown on GitHub's **Code** menu, then open the cloned folder containing `package.json`.

### 1. Install dependencies

```sh
npm ci
```

### 2. Configure PostgreSQL

Run the following SQL against your PostgreSQL `postgres` database, using pgAdmin or `psql` (fresh setup only):

```sql
CREATE DATABASE core_banking_v3;
```

In Windows PowerShell, copy the example configuration:

```powershell
Copy-Item .env.example .env
```

On Linux/macOS, use `cp .env.example .env` instead. Edit `.env` with your local database user and password. Keep it private and never commit it.

```dotenv
PORT=3000
HOST=127.0.0.1
NODE_ENV=development
APP_ORIGIN=http://localhost:3000
DB_HOST=localhost
DB_PORT=5432
DB_NAME=core_banking_v3
DB_USER=postgres
DB_PASSWORD="REPLACE_WITH_YOUR_LOCAL_PASSWORD"
DB_SSL=false
```

An explicitly configured `DATABASE_URL` takes precedence over the individual database variables. Use your existing database configuration if upgrading rather than creating a new database; see [upgrade instructions](UPGRADE-V3.0.1.txt).

### 3. Initialize the database and bootstrap an administrator

```sh
npm run db:check
npm run db:migrate
npm run admin:create -- admin@example.test Bank Admin
```

Keep the generated temporary admin password private. The bootstrap command is for a fresh database without an existing admin.

### 4. Start the server

```sh
npm start
```

Open http://localhost:3000/admin/, sign in and change the temporary password. Use the admin portal to create branches and assign employees/managers. Register fictional customers at http://localhost:3000/customer/. Use the [test walkthrough](docs/TEST-WALKTHROUGH.md) to exercise KYC, account approval and financial workflows.

For development with automatic restart, run `npm run dev` instead of `npm start`.

## API overview

| Route | Purpose |
| --- | --- |
| `GET /health` | Application health |
| `GET /ready` | Database readiness |
| `/api/...` | Customer-facing banking APIs |
| `/api/employee/...` | Employee APIs |
| `/api/manager/...` | Manager APIs |
| `/api/admin/...` | Administration APIs |

Protected routes require the appropriate authenticated session. See `src/customerApi.js`, `src/staffApi.js`, `src/servicesApi.js` and `src/loansApi.js` for detailed route implementations.

## Testing

```sh
npm test
```

The default suite uses isolated PGlite databases rather than the application database. It includes tests for health, password handling, customer and employee workflows, branch access, service requests and loans. PGlite tests serialize connections and do not establish real multi-connection behavior.

To test against native PostgreSQL, first create a disposable database called `core_banking_test`, then run in PowerShell:

```powershell
$env:TEST_DATABASE_URL="postgresql://postgres:URL_ENCODED_PASSWORD@localhost:5432/core_banking_test"
npm test
Remove-Item Env:TEST_DATABASE_URL
```

The runner requires a database name ending in `_test` and creates temporary schemas. Replace the placeholder with a URL-encoded local password; do not commit it.

GitHub Actions is configured to run the default tests, native PostgreSQL tests and a Docker image build on pushes and pull requests.

**Current verification:** the uploaded source initially reported 29 passed and 1 failed because `test/customer.test.js` expected five migrations rather than the six present. After updating that assertion to six, the default PGlite test run on Node.js 22.16.0 reported 40 passed and 0 failed (including parent tests). The GitHub-ready package includes this test-only correction. Application code and SQL migrations are unchanged.

Native PostgreSQL and container builds have not been verified in this review. In particular, migration 006 explicitly references `public.review_audit`, while the native test helper creates an isolated schema; this may require a schema-aware test or migration strategy before CI passes. Do not edit already-applied migrations without accounting for their stored checksums. Older documentation describes the five-migration version and should be read with this distinction in mind. See [verification notes](docs/VERIFICATION.md).

## Docker (optional)

Install Docker with Compose, create a private `.env` file and set `DOCKER_DB_PASSWORD` to a strong local demonstration password. Then run:

```sh
docker compose up --build -d
docker compose ps
docker compose exec app node src/bootstrap.js admin@example.test Bank Admin
```

The bootstrap command is only for a new database. Visit http://localhost:3000/admin/. Stop the services with `docker compose down` (without `-v` to retain the database volume).

Kubernetes manifests are provided as deployment templates and require real environment-specific image, database, TLS and ingress configuration. No live deployment is claimed. See the [deployment guide](docs/DEPLOYMENT.md).

## Documentation

- [Database schema and design](docs/DATABASE.md)
- [Branches, services and loan features](docs/NEW-FEATURES.md)
- [Functional testing walkthrough](docs/TEST-WALKTHROUGH.md)
- [Deployment configuration](docs/DEPLOYMENT.md)
- [Verification and limitations](docs/VERIFICATION.md)
- [Upgrade notes for v3.0.1](UPGRADE-V3.0.1.txt)

## Security and limitations

The code implements salted scrypt password hashing, session-based authentication, role/branch checks, request validation, rate limiting and transaction handling. These are application-level mechanisms, not proof of production security or regulatory compliance. A security audit, dependency vulnerability checks, real PostgreSQL concurrency validation and deployment verification are still recommended. Real identity verification, external payments, credit scoring, OTP/SMS/email, automated collections and production-bank compliance are outside the scope of this project.

Never commit `.env`, actual customer data, database backups, real KYC documents, private keys or deployment credentials. The included sample images are intended for fictional demonstrations only.

## License and project status

Educational project, version 3.0.1. The package declares `UNLICENSED`; no open-source license is provided. Public repository visibility alone does not grant reuse rights.
