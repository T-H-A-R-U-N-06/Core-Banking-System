# Version 3 additions

The previous ZIP did not include branches, structured card/address services or loans. Version 3 includes them. No previous extraction or installation is needed.

## Branch ownership

Admin creates branches and assigns employees/managers. Customers choose a home branch on registration. They may open accounts in another branch. Home branch owns KYC/address/support; account branch owns account/card/cash/loan work. Backend checks both role and branch on staff lists, record access, approvals, card blocking, cash requests, assignments and reports. Admin reports are bank-wide.

A related customer may be visible in more than one branch because they hold accounts there. Staff customer details show only that staff branch's accounts. KYC document review and address-proof decisions remain with the customer's home branch.

Cross-branch beneficiaries and transfers remain internal to the same bank. Branch codes are internal project identifiers, not real IFSC codes.

## Service requests

- CARD_REQUEST: customer submits for an account with spending permission → employee recommends → manager approves and creates a DEMO-CARD record.
- CARD_BLOCK: customer blocks their own card, or staff of its account branch blocks it with a reason. The status changes immediately and a completed workflow record is saved. Repeat blocking is harmless. No unblock endpoint exists.
- ADDRESS_CHANGE: customer submits proposed address + new proof → employee reviews that exact proof and recommends → manager applies/rejects. The original address/proof stay current until approval. Old proof versions remain in the database. Rejected/returned requests can be replaced by new submissions.
- CLOSURE: each holder consents → employee recommends → manager validates zero balance, no open loans, no other pending requests, then closes the account and blocks any active linked cards. Statements remain available.

There is no cheque-book feature. Generic support tickets remain separate from these banking service workflows.

## Loan state model

```mermaid
stateDiagram-v2
    [*] --> APPLIED
    APPLIED --> APPROVED: Manager accepts employee recommendation
    APPLIED --> REJECTED: Manager rejects
    APPROVED --> ACCEPTED: Customer accepts rate and term
    ACCEPTED --> ACTIVE: Manager disburses
    ACTIVE --> CLOSED: Final scheduled EMI paid
```

Loan types: PERSONAL, EDUCATION, HOME, VEHICLE, BUSINESS, OTHER. These are labels for demonstration, not separate legal lending products. Amount range: ₹1,000 to ₹10,000,000. The customer application asks for type and amount, plus account selection only when more than one eligible account exists. No income/collateral/document application is added for this simple version.

The manager's rate and term are frozen in the approved offer. Customer sees monthly EMI, total interest and illustrative monthly schedule before acceptance; actual dates are generated on disbursement. Changing approved terms is not supported—review them carefully before approval.

Monthly reducing-balance EMI uses annual-rate basis points and integer-paise rational arithmetic. Monthly interest is rounded to the nearest paise; the final EMI clears the exact remaining principal and interest. Some extreme amount/rate/term combinations cannot amortize with two-decimal payments and are rejected with a shorter-term/lower-rate message. No invalid or negative-amortization schedule is stored.

Manual installment payments are ordered and paid in full. Late installments show overdue; no extra penalty or daily interest is added. Early scheduled payment does not change the quoted interest. There is no autopay, partial repayment, special foreclosure calculation, or external payment gateway.

## Data model impact

Four new tables only:

| Table | Stores |
|---|---|
| branches | Branch metadata and active status |
| cards | Demo reference, owner/account, active/blocked state |
| loans | Application, approved terms, acceptance, disbursement, principal balance |
| loan_installments | Monthly amounts/dates, principal/interest split and payment reference |

Existing workflow_requests stores service/loan review progress. Existing transactions and transaction_entries record disbursement and EMI postings. Existing kyc_documents stores versioned new-address proof. Existing audit_events and notifications record decisions. Branch foreign keys are added to existing customer/account/staff/request records.
