# Version 3 — test the portals in order

Start from README with `core_banking_v3`. Use fictional customers and the sample PNG proofs. Your old database stays separate.

## 1. Admin and branches

1. Bootstrap admin, sign in at `/admin/`, change its temporary password.
2. Open **Branches**. Main Branch exists. Add a second branch, for example code NORTH, name North Branch, a fictional address.
3. In **Users & staff**, create an employee and manager for Main, then another employee and manager for North. Save temporary passwords privately and change them on each first login.
4. Check the assigned branch displayed beside the portal label. Admin can change assignments; affected sessions end immediately.

## 2. Two customers and KYC

1. Register Customer A with home branch Main and Customer B with home branch North. Use separate browser profiles for the customers. Save both customer numbers.
2. Each customer uploads `samples/fictional-identity.png` as IDENTITY and `samples/fictional-address.png` as ADDRESS, then submits KYC.
3. Each branch's employee: Customers → Open → download/review both documents as valid with notes. Then Review queue → KYC request → recommend to manager.
4. Each branch's manager: Approval queue → approve its KYC request.
5. Both customers see VERIFIED. Main staff must not see unrelated North-only records or requests.

## 3. Account opening and funding

1. Customer A requests a Main savings account; B requests a North savings account.
2. The correct branch employee recommends ACCOUNT; its manager approves. Accounts become ACTIVE with zero balance.
3. Main employee records a fictional DEPOSIT of ₹5000 for A's account, using A's customer number and a unique fictional receipt such as DEMO-DEP-001. The manager approves; A sees ₹5000.
4. Repeat for B if desired. No direct pgAdmin balance edits are needed.

## 4. Beneficiary across branches

1. A saves B's active account number in Beneficiaries. The list shows North Branch.
2. A selects it in Transfers and sends ₹100. A's account is debited and B's is credited.
3. Statements in both accounts show the reference. Filter dates and download CSV.
4. Try an external/unknown account number: it must be rejected. A transfer exceeding available funds must make no balance changes.

## 5. Card request and blocking

1. Customer A → Service requests → select account → Request card.
2. Main employee recommends CARD_REQUEST; Main manager approves.
3. A sees an ACTIVE DEMO-CARD reference. North staff cannot manage it.
4. A clicks Block immediately and enters a reason. Card becomes BLOCKED without waiting for approval, and CARD_BLOCK appears in service history.
5. Repeated blocking does not duplicate the action. There is no unblock action; a new card request creates a replacement through review.

These are demo records. They cannot be used at an ATM, merchant, or payment gateway.

## 6. Address-change service

1. A → Service requests → new fictional address and a new PDF/PNG/JPEG proof → submit.
2. Profile must still show the old address.
3. Main employee opens ADDRESS_CHANGE in Review queue, downloads the submitted proof and saves its proof review. Reopen the same request and recommend it to the manager.
4. Manager approves; Profile now shows the new address and the approved proof becomes the current address evidence. KYC stays verified.
5. Try another change and reject it. The approved address must stay unchanged. For CHANGES_REQUIRED, submit a new request with corrected proof.

Profile can update phone, but cannot bypass address review.

## 7. Loan request, approval and disbursement

Use an individual account before adding joint holders.

1. A → Loans → loan type EDUCATION, amount ₹1200 → submit. With one eligible account, the linked account is selected automatically. No balance change occurs.
2. Main employee recommends the LOAN request.
3. Main manager → Approval queue → LOAN → annual rate `12`, months `3`, approval reason → approve. Balance still does not change.
4. A → Loans → Details & EMIs → inspect annual rate, monthly EMI, total interest and illustrative schedule → accept the offer explicitly.
5. Main manager → Loans → Details & EMIs → reason → Disburse approved loan.
6. A's account receives ₹1200 once and three monthly installments appear, starting one month after actual disbursement. A second disbursement attempt is rejected.

## 8. Monthly EMI repayments

1. A opens the loan and clicks **Pay this EMI** for the next unpaid installment. The linked account is debited; installment gets a payment reference; outstanding principal falls.
2. Repeating the same paid-installment request returns its old reference, without a second debit.
3. Later installments cannot be paid out of order. Insufficient funds or a frozen account prevents payment without changing loan/balance records.
4. Pay remaining installments for this short demonstration. Early scheduled payment is allowed, including scheduled interest. The final EMI may be adjusted for paise rounding.
5. Loan becomes CLOSED with outstanding principal zero. Payment history and account statements remain available.

Payments are manual, not auto-debited. Overdue unpaid dates are flagged; there are no late fees, daily penalties, partial payments or early-settlement discounts in this version. A linked open loan blocks account closure and adding joint holders.

## 9. Joint accounts and spending permissions

After completing the loan, A invites B to A's account. B accepts. An active-account addition needs Main employee recommendation and Main manager approval. B's KYC is verified by North, but the account remains managed by Main.

B initially sees the account with no transfer permission. A requests permission from Overview → Holders; B consents in Account requests. Main employee recommends, Main manager approves. Permission changes remain audited.

## 10. Account-closure service

1. Move or withdraw the remaining account balance. For withdrawals, employee records the request and manager approves.
2. Every holder uses Service requests → Record closure consent.
3. Employee recommends CLOSURE. Manager approves only if balance is zero, all consents exist, no open loan remains, and other pending account requests are resolved.
4. Account becomes CLOSED and linked active cards become BLOCKED. Statements remain available.

## 11. Support, audit and controls

- Customer submits a Support ticket. Its home-branch manager assigns it to a same-branch employee. Employee replies/resolves; customer sees replies and notifications.
- Admin changes transfer limit; over-limit transfers fail. Restore the test limit afterward.
- Admin suspends an employee or resets a password; old sessions stop working.
- Check branch manager reports/audit and admin bank-wide reports/Loans.
- Admin System shows **five** migrations. `npm run db:inventory` shows **24** tables including schema_migrations.

## Before cloud deployment

Run the test suite against a disposable native PostgreSQL `_test` database, inspect the layout/file upload in your browser, test Docker Compose, and test backup/restore. Later verify cloud TLS, branch permissions, ingress upload size and data persistence after a container restart. See DEPLOYMENT.md. Nothing in the ZIP provisions cloud services automatically.
