# Fraud and risk check: setup (P4-16)

Owner: Prathamesh (integrations, messaging and documents lane). Migration **0136 is not applied to hosted**. No fraud vendor has been chosen, so the
request format in `apps/api/src/modules/integrations/providers/fraud-rest-adapter.ts` was **invented to be reasonable and has not been run against any
vendor**. The internal checks need no vendor and work as soon as the migration is applied.

## What it does

Before a file can go to a bank, an application is checked. The result is a **band**: LOW, MEDIUM or HIGH, with the reasons.

| Check (internal, always)                                                                   | Result                                                                                                |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| The same **mobile number** or **e-mail address** on other applications in the last 30 days | 2 or more applications: HIGH. 1 of another customer: MEDIUM. 1 of the same customer: no hit           |
| The same **PAN** on other applications in the last 30 days                                 | 2 or more: HIGH. 1 of another customer: HIGH. Same customer once: no hit                              |
| The same **address** (same first line and pincode) on other customers' applications        | 4 or more customers: HIGH. 2 or 3: MEDIUM. 1 (a family): no hit                                       |
| The applicant or the employer is on the **negative list**                                  | HIGH                                                                                                  |
| The name does not match the latest provider **KYC** result (PAN or bank account check)     | Under 40 out of 100: HIGH. 40 to 74: MEDIUM. 75 or more: no hit                                       |
| A **fraud vendor** (when one is connected and the customer has consented)                  | Its own band is added. A vendor that did not answer is a MEDIUM hit and the check is **not complete** |

The numbers are constants in `apps/api/src/modules/integrations/fraud/rules.ts`. They are the first reading of the plan ("the third application with the
same mobile in 10 days is HIGH") and should be tuned with the first tenant's real data. A hit is a fixed sentence and a count; it never names another
applicant or application.

**HIGH puts the application on hold** with the reason ("Fraud check HIGH: same mobile number on other applications"), through the application's own hold
(`on_hold`, `hold_reason`). It never replaces somebody else's hold, and a closed, rejected, withdrawn or cancelled application is not held.

**A vendor that does not answer is never a pass.** The check is recorded as `VENDOR_ERROR`, its band is at least MEDIUM, it is not "cleared", and the Risk
card says it is not complete. When the vendor can recover (a timeout, a busy vendor) the stage job tries again after 5 and then 15 minutes, three
attempts in all. A person can run the check again at any time.

## When it runs

- By itself, when an application reaches **UNDER_REVIEW** or **READY_FOR_SUBMISSION** (a `FRAUD_CHECK` job, one per event).
- By a person, from the **Risk card** on the application (button Run check or Run again), or `POST /v1/applications/{id}/fraud-checks`.

## The override

A person with `fraud.override` (the owner and Compliance) can override the **latest** HIGH check by giving a reason (5 to 500 characters of plain words).
The reason is kept in the audit trail with their name. The override lifts the hold the check put, and only that hold: a hold a person set for another
reason stays. A later check with the very same hits is HIGH again but is **not held again**; a new hit (for example another application on the same mobile
number) holds it again.

## The negative list

Screen **Negative list** (Governance and Administration). `fraud.read` sees it; `fraud.override` adds and switches off. An entry is a **mobile number, an
e-mail address, a PAN or an employer**. A number, address or PAN is kept only as a keyed hash (the same blind index the customer tables use) with a masked
form to show (`+91 ****** 3210`, `a***@example.test`, `ABCDE****F`); the value typed is never stored, logged, audited or returned. An employer is a company
name, hashed from its words (so "Acme Traders Pvt. Ltd." and "ACME TRADERS PRIVATE LIMITED" are one) and shown as typed. Entries are switched off with a
reason, never deleted; adding a switched-off value again switches it on.

After the HMAC secrets are rotated (`MOBILE_HMAC_SECRET`, `HMAC_SECRET`), entries must be added again: an entry is keyed with the key of the day it was
added.

## Connecting a fraud vendor (optional)

On **Integrations**, add a connection for the capability **Fraud and Risk Check** (`FRAUD.CHECK`), provider `FRAUD_REST` (the simulated `MOCK` is for
testing and is refused in production), environment sandbox or production, the vendor's `apiEndpoint` (https only), and a vault reference for the
credentials. The vault entry holds `apiKey` (sent in an `Authorization: Bearer` header, never in a URL). There is **no production vault yet (OD-INT-001):
the registry refuses the development vault and any simulated provider in production, so a real vendor cannot be called from production until one exists.**

What the vendor receives: the applicant's **name, mobile number, e-mail address and pincode**, the product and the amount, and our reference for the
application. **Never a PAN, an Aadhaar number, a date of birth or a document.** What comes back is read for a band, a count of signals and a reference:
no text of the vendor's is kept.

The vendor is asked only for a customer who has given a **live consent** of purpose `VERIFICATION_CHECK` with purpose target **`FRAUD_CHECK`**. This is an
assumption of this task (the same idea as DigiLocker's `DIGILOCKER` target); confirm it with Vaibhav and Bhushan. Without it the check says
"The fraud vendor was not asked: the customer has not given consent" and only the internal checks stand.

## What is refused, on purpose

- Another tenant's application, and one outside the user's record scope: 404. In scope but without the code: 403.
- Overriding a check that is not HIGH, one already overridden, or one that is not the latest: 409.
- A reason with a PAN, an account number or a date of birth in it: 422.
- A mock vendor, or the development vault, in production: the vendor part is recorded as an error, never as a pass.

## Not built

- Any real vendor: this is a generic REST connector with an assumed format. **Confirm with the chosen vendor**: every path, header and field name; what it
  needs to match a person (a PAN? a date of birth?) and whether it may be sent them; whether a repeated key returns the same answer; its real bands.
- **P4-03 dedupe results** (migration 0115, Bhushan) are not in the repository yet, so the check does not read them. When they exist, one more hit can be
  added in `rules.ts` and `FraudSubjectPort`.
- A hold does not stop a lender case from being created or submitted: today it tells operations that work is paused, and stops automatic advancing. Making
  the lender-case service refuse a held application is a change in the lender-cases module (Devyani) and the applications module (Dipanshu).
- Per-tenant thresholds, and a screen for the history of checks (the history is `GET /v1/applications/{id}/fraud-checks`).
- Bulk loading of an industry negative list (the column `source` already allows `INDUSTRY_LIST`).

## Apply on hosted

Apply the migration **before** deploying the code: `npm run apply:hosted -w @dsa/tools -- 0136` (dry run), then `--confirm`. Verify and rollback scripts
are in `tools/sql/0136/` (the rollback is refused while either table holds a row).
