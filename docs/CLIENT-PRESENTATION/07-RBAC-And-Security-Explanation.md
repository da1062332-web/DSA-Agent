# 07 — Role-Based Access Control (RBAC) and Security, in Plain English

---

## 1. The idea in one sentence

**Not every employee can see or do everything.** Each person gets a role that matches their job, and the platform shows and allows only what that job needs.

Explain it with an office analogy:

> "Think of the office building. Everyone has an ID card, but the card opens only the doors your job needs. A telecaller's card opens the calling room. The accounts card opens the finance room. Only the owner's card opens the safe — and even the owner needs a second person to sign before money leaves."

---

## 2. What each role can reach (simple version)

| Role | Can work on | Cannot touch |
| --- | --- | --- |
| **Telecaller** | Their leads and their queues' leads: calls, outcomes, handover | Customers' loan files, documents, lenders, money, settings |
| **Relationship Manager** | Their leads, customers and loan files; documents and consents | Accepting documents, submitting to lenders, money, settings |
| **Loan Operations** | Loan files, documents (review), verifications, lender submissions, sanctions | Leads, commission, payouts, settings |
| **Finance Executive** | Commission, payout requests, invoices, reconciliation | Approving payouts or plans; leads and loan files |
| **Compliance Officer** | Read-only oversight of business records; audit; privacy; complaints | Changing business records, money, users |
| **Branch / Team Manager** | Their branch's or team's work; assigning leads; verifying disbursements (Branch) | Money approvals, organisation settings |
| **Lender Policy Manager** | Business rules and lender policies | Customer data, money |
| **Owner** | Everything in the organisation; approvals; settings | Approving their own requests; the Data-Breach Register actions (Compliance) |
| **Connector** (sub-agent) | Only their own referrals, statements and rate card, in a separate portal | The staff application and any customer details |

Document 03 has the full detail.

---

## 3. How access is controlled — three layers

| Layer | What it does | Example |
| --- | --- | --- |
| **1. The menu** | A person only sees the screens their role allows | A Telecaller's menu has no "Payouts" |
| **2. The page address** | Typing a hidden page's address shows a "Forbidden" page | A Telecaller types `/payouts` → Forbidden |
| **3. The server** | Every action is checked again by the server, whatever the screen shows | Even a crafted request to approve a payout is refused unless the person holds the approval right |

**The server is the real gatekeeper.** The menu is only a convenience; hiding a button never grants or removes access on its own.

---

## 4. Scope: not just *what*, but *whose*

A role decides **what** someone can do. The **scope** of their assignment decides **whose records**:

| Scope | Sees | Typical use |
| --- | --- | --- |
| **Own** | Records they own | An RM's own complaints |
| **Team** | Their team's records | Team Manager |
| **Branch** | Records of the branches assigned to them | Branch Manager, branch staff |
| **Tenant** (organisation) | Everything in the organisation | Owner, Compliance |

**What happens if someone tries to open a record outside their scope?** The platform answers "not found" — it does not even confirm the record exists. *Example:* an RM in Pune who types the address of a Mumbai file gets "not found".

---

## 5. Why data isolation matters

- **Between client organisations:** every client's data is kept separate at the database level (row-level security). One DSA can never see another DSA's leads, even though both use the same platform. This is tested automatically on every endpoint.
- **Between Connectors:** a Connector sees only their own referrals and money; a referred customer appears as a masked name and a coarse stage.
- **From Qloax itself:** Qloax's platform operators manage client accounts **without access to customer data**. If Qloax support needs to look at a problem, it must **request access**, and the client's Owner **approves, denies or revokes** it in Approvals.

---

## 6. How sensitive customer information is protected

| Protection | What it means for the client |
| --- | --- |
| **Masking in lists** | Mobile numbers and emails are partly hidden on screens and in reports |
| **Encryption of identity numbers** | PAN and bank account numbers are stored encrypted; only a few roles can reveal them, and every reveal is recorded |
| **Phone reveal with consent** | A Telecaller sees the full number only when about to call, only with an active contact consent, and the reveal is audited |
| **Aadhaar masking** | Aadhaar images are masked (first 8 digits) **before** they are stored; PDFs of Aadhaar are refused for that reason |
| **Credit bureau** | Name, PAN and date of birth are sent to the bureau but **not stored**; only the score summary is kept |
| **File safety** | Only PDF, JPEG and PNG; the real file type is checked; files are scanned for malware; download links expire |
| **No sensitive numbers in notes** | Free-text fields (notes, comments, disclosure proof) refuse PAN, Aadhaar and account numbers |
| **Consent before sharing** | Data goes to a lender only under an active "Share with lender" consent naming **that** lender; every share is logged with the fields sent |
| **Retention** | Each data class has a retention period that cannot go below the platform minimum |

---

## 7. How unauthorised or risky actions are prevented

| Control | Example |
| --- | --- |
| **Permission check on every action** | A Finance Executive clicking "approve payout" is refused |
| **Maker-checker (separation of duties)** | The person who uploaded a document cannot accept it; who recorded a tranche cannot verify it; who created a plan or payout cannot approve it; who wrote a rule cannot approve it |
| **Step-up code for sensitive actions** | Approving payouts and similar actions ask for a fresh two-factor code (when MFA is switched on) |
| **No silent overwrite** | If two people edit the same record, the second save is refused as out of date, instead of overwriting |
| **No double submission** | A double-click or retry does not create a second payout, lead or task |
| **Gates in the workflow** | No submission without complete documents, fee disclosure and lender consent |
| **Audit trail** | Every important action is logged with who, when and what changed; logs are sealed into a hash chain |
| **Instant removal of access** | Suspending a user blocks login immediately; history stays |

---

## 8. Ready-made and custom roles

- **Standard roles** come ready-made and are maintained by Qloax; they cannot be edited from the screen, which prevents accidental damage.
- If a client needs a different combination, the Owner creates a **custom role** from the permission catalogue.
- The **Permissions Matrix** shows every role against every permission, which is useful for the client's own internal audit.

---

## 9. What you may say — and what you should not

**You may say:**
- "Access is enforced by the server, not just hidden in the screen."
- "Each client's data is isolated at the database level, and this is tested automatically."
- "Sensitive actions follow maker-checker."
- "Every important action is in an audit trail."
- "We collect and prove consent before sharing data with a lender."

**Do not claim (not verified today):**
- "Two-factor authentication is enforced in production" — it is built but **switched off** in the current production setting.
- "The audit chain verification is green" — the Verify button currently gives a **false alarm** (O-13).
- "We are certified / penetration tested / ISO / SOC 2" — no such evidence is in the project.
- "Customer upload files are in cloud storage" — staff documents use cloud storage with a malware scanner when configured; **customer upload-link files are still on local storage** (audit item AUD-013, partly fixed).

> **Presenter-only:** the internal security audit (1 Dec 2026) still lists one open Critical item that is an operational credential rotation (AUD-003) and a few medium items. They are not product features, but they are a reason not to promise "fully hardened for production" until the team signs off.

---

## Where to verify (presenter only)

- Screen rules and route guard: `apps/web/src/shell/access.ts` (`routeAllowed`, `ruleFor`; comment at top: "presentation only: the API enforces every permission").
- Scope types: `packages/contracts/src/kernel.ts` (`ScopeType`).
- Out-of-scope = 404: `apps/api/src/modules/reporting/dsa-dashboards.ts` header (Contracts §6); isolation tests in `tests/isolation/`.
- Encryption of PAN/account: `apps/api/src/modules/origination/connectors/connector-service.ts` header, `crm/customers/identity-crypto.ts`.
- Phone reveal: `crm/leads/telecalling.ts` (API-LEAD-017).
- Aadhaar masking: `origination/applications/aadhaar-mask.ts`; scanning: `document-backends.ts`; signed links: `document-store.ts`.
- Free-text guard: `packages/contracts` `freeTextNoS3`.
- Consent gate for lenders: `origination/lender-cases/service.ts` (~l.155–170).
- Support access approval: Approvals screen; `packages/contracts/src/platform-admin.ts` (`SupportAccessGrantStatusSchema`).
- Open items: `docs/AUDIT_FINDINGS_STATUS_2026-12-01.md`, `docs/DSA_FINAL_RELEASE_READINESS.md` §7.
