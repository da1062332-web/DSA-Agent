# 01 — Complete Module-Wise Explanation

Every module below follows the same nine points. Modules are in the order a loan moves through the business, then finance, then control and administration.

Status labels: **Available**, **Partly available**, **Not available** (see document 00).

---

## Module map: the names you were asked about vs. what the platform has

Some module names that clients use do not exist as separate screens. This table tells you where that work lives, so you never invent a screen.

| Name the client may use | Where it lives in the platform | Status |
| --- | --- | --- |
| Authentication and Login | Sign-in, two-factor, Account Security | Available (two-factor switched off in production) |
| Dashboard | Home (one dashboard per role) | Available |
| User Management | Settings → Users & Directory | Available |
| Role and Permission Management | Settings → Roles & RBAC, Permissions Matrix | Available |
| DSA Management / DSA Owner Management | Your whole DSA business is one **organisation** (tenant). The Owner is created when Qloax sets up the organisation in the **Platform Console** | Available (Qloax-side) |
| Lead Management / Lead Assignment | Leads (assignment, reassignment, handover, duplicate review are inside Leads) | Available |
| Customer Management / Customer Profiles | Customers | Available |
| Follow-up Management | Tasks, callbacks in the Call queue, Field visits, Activity | Available |
| RM Management / Telecaller Management | No separate screen. Users + Teams + Work queues + Workforce + Performance | Available as parts |
| Lender Management / Product Management | Lenders, Products | Available |
| Loan / Application Management | Applications | Available |
| Document Management / Document Sharing | Documents, Document sharing | Available / Partly available |
| Credit Report Management | Credit bureau card on the customer (part of Verification) | Partly available (defect O-01) |
| Verification | Verification, Verification workbench | Available |
| Approval and Rejection | Spread across the flow: document accept/reject, credit review, lender decision, tranche verification, Approvals screen for money and plans | Available |
| Complaint Management | Grievances | Available |
| Commission / Incentive / Payout Management | Commission, Staff incentives, My incentives, Payouts | Partly available |
| Reports and Analytics | Performance, Targets, Leaderboard, Reports & Catalogue, Customer feedback | Available |
| Notifications | Notifications (bell) | Partly available (limited events) |
| Audit Management / Evidence Pack Export | Audit | Partly available (O-13, O-14) |
| Data-Breach Register | Privacy and consent → Data Breaches tab | Available |
| Compliance Management | Audit + Privacy and consent + Negative list + consent gates in the flow | Available |
| Organization and Tenant Management | Settings → Organisation, Branches, Teams; Platform Console for Qloax | Available |
| Settings and Profile Management | Settings hub, Account Security | Available |

---

## How people reach each screen (important for the demo)

- **Left menu:** the workspaces (Workspace, Sales & CRM, Loan Origination, Finance & Settlement, Partners & Operations, Analytics & Performance) and a short **Rules** group (Rule sets, Decisions, Automation rules) for those who hold them.
- **Settings** (button at the bottom of the menu): shown only to administrators (people who can manage configuration, users, organisation or roles — in practice the Owner, and the Branch Manager for users). It holds Organisation, Branches, Teams, Work queues, Users, Roles, Permissions, Configuration, Support desk, Integrations, Import and export, Audit Trail, Privacy and consent, Account Security.
- **Menu search box** (top of the menu): finds any screen the person may open, including **Audit**, **Privacy and consent**, **Lead sources**, **Telephony** and **Partner portal**. This is how a **Compliance Officer** (who is not an administrator) opens Audit and Privacy; the Compliance dashboard tile also links to Audit.
- **Negative list** has no menu or search entry today; it opens at the address `/fraud/negative-list` for people allowed to read it.

---

# A. Getting in and daily workspace

## 1. Authentication and Login — Available (two-factor: Partly available)

**1. What is this module?** The secure front door. Staff sign in with email and password; a second code from an authenticator app can be required.

**2. Why do we need it?** Loan files hold PAN, Aadhaar and bank data. Only the right people may get in, and every action must be tied to a named person.

**3. Who uses it?** Every staff user, every Connector (sub-agent) portal login, and Qloax platform operators.

**4. How does it work?**
1. Open the login page, enter email and password.
2. If two-factor is switched on, enter the 6-digit code from the authenticator app (first-time users scan a QR code to set it up).
3. The platform loads the person's roles and permissions and opens their Home dashboard.
4. A Connector login lands on the Connector Portal and sees nothing else.
5. "Forgot password" sends a one-time reset link. The message is the same whether the email exists or not, so nobody can test which emails are registered.

**5. Important buttons and actions**
- **Sign in** — checks the password (gives up after 15 seconds of no answer).
- **Forgot password** — emails a reset link.
- **Sign out** — clears the session, the cached data and the page.
- **Account Security** (menu) — set up or check the authenticator app.

**6. Information displayed:** login form, error "Invalid email or password", the two-factor code box, the security page.

**7. Business example:** A new Telecaller joins on Monday. The Owner invites her; she receives an email, sets her password and on first login lands directly on her call queue dashboard.

**8. Expected outcome:** Only invited, active staff get in; each person sees only their own workspace.

**9. Related modules:** Users (invitation, suspension), Roles, Account Security, Audit.

> **Honest note:** Two-factor is built and enforced by the server when switched on, but the current production setting has it off. Until it is on, money approvals that need a "step-up" code cannot be completed (see Payouts).

---

## 2. Home Dashboard — Available (with limits)

**1. What is this module?** The first screen after login. It is different for each role: a Telecaller sees leads to call; Loan Operations sees files in review; the Owner sees the whole business.

**2. Why do we need it?** Each person should start the day knowing what needs their attention, without searching.

**3. Who uses it?** Every staff user. A person with more than one role gets a **role switcher** at the top.

**4. How does it work?** The dashboard reads live records (leads, applications, tasks, verifications, payouts, audit events) that the person is allowed to see, and shows counts, a funnel chart and a priority list. Owners and Branch Managers also get the "DSA cards": funnel by lender, commission earned vs received, and turnaround time, with a month picker and drill-down to branch and person.

**5. Important buttons and actions**
- **Role switcher** — move between dashboards if you hold several roles.
- **Date filter** — present on role dashboards (see the note below).
- **Month picker and breadcrumbs** on the DSA cards — change the month; click a branch, then a person, to drill down.
- **Quick-link cards** (Owner) — jump to Leads, Applications, Users, Audit and other modules.

**6. Information displayed:** KPIs per role (document 05 lists every number and its exact meaning).

**7. Business example:** At 9:30 am the Branch Manager opens Home, sees 12 unassigned new leads and a team queue backlog of 20 tasks, and reallocates leads before the team starts calling.

**8. Expected outcome:** Faster morning decisions; fewer status calls.

**9. Related modules:** Leads, Tasks, Applications, Verification, Payouts, Reports, Audit.

> **Honest note:** Role-dashboard tiles count the most recent 50–100 records loaded, not the full database, and the date filter on those tiles does not change the numbers today. The DSA cards (funnel, commission gap, turnaround) are calculated by the server for the chosen month and are the reliable monthly figures. Details in document 05.

---

## 3. Tasks — Available

**1. What is this module?** A to-do list for every person and every team queue, linked to a lead, application or lender case.

**2. Why do we need it?** So no customer is forgotten. The platform creates tasks automatically, so follow-ups don't depend on memory.

**3. Who uses it?** Owner, Branch Manager, Team Manager, RM, Telecaller, Loan Operations.

**4. How does it work?**
1. Some tasks are created automatically: a **"First contact"** task for every new lead, a **call-back reminder** when a customer asks to be called later, a **follow-up task for the RM** (next day, 10:00 am) when a Telecaller hands over a lead, and a follow-up when a field visit is missed.
2. Staff can also create tasks by hand.
3. Tasks have a type, priority (High/Medium/Low), due time and an SLA class.
4. Views: **Mine**, **Queues** (team work queues) and **All Visible**.

**5. Important buttons and actions:** **Create task**, **Complete task**, **Delete** (soft delete, kept in history), status filter, the Mine / Queues / All Visible tabs.

**6. Information displayed:** title, type, priority, due date, overdue flag, linked record (click to open the lead or file), status.

**7. Business example:** A lead comes in at 6 pm. The platform assigns it and creates "First contact: Ravi Kumar" due next morning, so the Telecaller sees it first thing.

**8. Expected outcome:** Every lead and file has a next action with an owner and a deadline.

**9. Related modules:** Leads, Call queue, Applications, Lender cases, Field visits, Notifications.

---

## 4. Approvals — Available

**1. What is this module?** One inbox for decisions that need a senior person.

**2. Why do we need it?** Money and access decisions should never be made by the same person who asked for them.

**3. Who uses it?** People with configuration, commission-plan approval or payout approval rights — in practice the **Owner**.

**4. How does it work?** Two tabs: **Finance** (payout requests and plans waiting for approval, with a link to Payouts) and **Support access** (Qloax support asks for temporary access to your data; you approve, deny or revoke it).

**5. Important buttons and actions:** **Approve**, **Deny**, **Revoke**, **Open Payouts**.

**6. Information displayed:** what is waiting, who asked, when, and the amount where relevant.

**7. Business example:** Qloax support needs to look at a problem in your account. They request access; the Owner approves it for a limited time and can revoke it any time.

**8. Expected outcome:** Sensitive actions always have a second, named approver.

**9. Related modules:** Payouts, Commission, Platform Console, Audit.

---

## 5. Activity — Available

**1. What is this module?** The shared log of every call, note, meeting and visit with a customer.

**2. Why do we need it?** Anyone who picks up a file can see the full conversation history, even if the original staff member is on leave.

**3. Who uses it?** Owner, Branch Manager, Team Manager, RM, Telecaller, Compliance.

**4. How does it work?** Calls logged from the Call queue, visits marked "visited", and manual notes all land here against the lead, customer or application. Free text is checked so nobody types PAN, Aadhaar or account numbers into notes.

**5. Important buttons and actions:** log an activity (type, outcome, duration, note), filter by record.

**6. Information displayed:** date and time, who, type (call, visit, note), outcome, duration, note.

**7. Business example:** A customer complains "nobody called me". The manager opens Activity and sees three call attempts with "No answer" on Tuesday, Wednesday and Thursday.

**8. Expected outcome:** A complete, trustworthy interaction history.

**9. Related modules:** Leads, Call queue, Field visits, Customers, Grievances.

---

## 6. Field Visits — Available

**1. What is this module?** Daily visit planning for RMs and managers who meet customers in person.

**2. Why do we need it?** To plan the day, prove the visit happened, and follow up on missed visits.

**3. Who uses it?** RM, Branch Manager, Team Manager (not Telecaller or Owner menus).

**4. How does it work?** Plan visits for a day (linked to a lead or application), reorder them, then **Mark visited** (location recorded only with consent) or mark **Missed** with a reason — a missed visit raises a follow-up task. Managers see **planned vs done** per person in the **Team** tab.

**5. Important buttons and actions:** **Today**, plan visit, **Mark visited**, **Missed**, tabs **My day** and **Team**.

**6. Information displayed:** the day's list, status (planned, visited, missed), linked record, team summary.

**7. Business example:** An RM plans 6 visits; 5 are marked visited, 1 is missed because the customer was travelling — a follow-up task is created automatically.

**8. Expected outcome:** Field productivity is visible and measurable.

**9. Related modules:** Activity, Tasks, Leads, Applications, Workforce.

---

## 7. Notifications — Partly available

**1. What is this module?** The bell icon and the Notifications page.

**2. Why do we need it?** People should be told when work lands on their desk.

**3. Who uses it?** Every staff user (not Connector logins).

**4. How does it work?** The platform sends an in-app notification for these events only: **lead assigned**, **lead reassigned**, **application assigned**, **task created**, **support ticket status changed**, **support ticket SLA breached**.

**5. Important buttons and actions:** **Mark Read**, tabs **All** / unread.

**6. Information displayed:** the event, the record, the time, read/unread.

**7. Business example:** A Branch Manager reassigns 10 leads to Priya; Priya gets 10 notifications and finds them in her list.

**8. Expected outcome:** Handovers are noticed immediately.

**9. Related modules:** Leads, Applications, Tasks, Support desk.

> **Honest note:** Lender decisions, sanctions and document rejections do **not** create a bell notification today; staff see them on the file and the dashboard. Staff can also opt in to browser push notifications (see module 47).

---

## 8. Support Desk and My Support Tickets — Available

**1. What is this module?** An internal helpdesk: staff report a problem with the system; the Owner (or support manager) works the queue.

**2. Why do we need it?** System issues are tracked with an SLA instead of getting lost in chat.

**3. Who uses it?** Every staff role can raise a ticket ("My support tickets"); people with ticket-management rights work the **Support desk**.

**4. How does it work?** Open → In progress → Resolved (a root cause is required) → Closed. A resolved ticket can be reopened if the fix did not hold. An SLA clock runs while the ticket is open; a breach sends a notification.

**5. Important buttons and actions:** **Send to support**, **Resolve**, status changes.

**6. Information displayed:** ticket, status, SLA hours, root cause, history.

**7. Business example:** A Telecaller cannot upload a document; she raises a ticket; the Owner sees it on the support desk and resolves it with the root cause "file too large".

**8. Expected outcome:** Internal issues are measured and closed.

**9. Related modules:** Notifications, Settings.

---

# B. Sales and CRM

## 9. Lead Management (including Lead Assignment) — Available

**1. What is this module?** The list of every potential borrower, from first enquiry until they become a loan application (or are closed).

**2. Why do we need it?** Leads are the DSA's raw material. Losing or double-working them is lost revenue.

**3. Who uses it?** Create: Branch Manager, Team Manager, RM, Telecaller. Read: also Owner and Compliance. Assign: Branch Manager, Team Manager. Merge and archive: Owner, Branch Manager.

**4. How does it work?**
1. **Capture.** A lead arrives from: a staff member (**Create Lead**), a Connector referral, a public **apply link**, ad-platform webhooks (Facebook, Google Ads, JustDial, set up under Lead sources), the partner API, or bulk import.
2. **Consent is recorded at capture** (purpose, channel, notice version). The platform does not accept a lead without it.
3. **Validation and masking.** Mobile and email are checked and shown masked in lists.
4. **Duplicate check.** The new lead is compared by mobile, email, and name + birth year + pincode. A match is **flagged** ("Exact duplicate", "May duplicate") and sent to the **Duplicate review** queue; the lead is still created so nothing is lost.
5. **Lead score (0–100)** with reasons: source, loan type, completeness of details, prime pincode. Telecallers call the best leads first.
6. **Automatic routing.** The lead is assigned by the routing rule (for example, by branch, or to a telecaller queue that speaks the customer's preferred language). If nobody is available, it falls back to the branch routing.
7. **First-contact task** is created for the new owner.
8. **Work the lead:** mark contact attempted, mark in progress, log call outcomes, schedule call-backs.
9. **Reassign** (manager) with a reason such as "Workload rebalance"; open tasks can move with it.
10. **Hand over to RM** (Telecaller) when the customer is interested.
11. **Qualify** (needs applicant type and requested amount; contact must have been attempted first) or **Disqualify** (needs a reason from the tenant's reason list).
12. **Convert to Loan Application** (RM) — creates the customer and the application in one step.
13. **Archive**, **Restore**, **Reopen** for leads that went quiet or were closed.

**5. Important buttons and actions**

| Button | What happens |
| --- | --- |
| **Create Lead** | Saves the lead with consent; runs duplicate check, scoring, routing and creates the first-contact task |
| **Mark contact attempted / Mark in progress** | Moves the status; counts the attempt |
| **Reassign** | Moves ownership with a reason; written to history |
| **Hand over to RM** | Telecaller passes the lead to an RM of the same branch (named, or the one with fewest open leads); RM gets a follow-up task next day 10:00 am |
| **Qualify Lead / Submit Qualification** | Records applicant type, income, amount, tenure, purpose; status Qualified |
| **Disqualify** | Needs a reason; cancels the owner's open tasks on the lead |
| **Convert to Loan Application** | Only for Qualified leads: creates customer + application; lead becomes Converted and read-only |
| **Archive / Restore / Reopen** | Close inactive leads; bring them back with a reason |
| **Duplicate reviews** | Merge two leads or dismiss the flag |
| **Manage Customer DPDP Consents →**, **Manage Lead Complaints →** | Jump to consent and complaint screens for this lead |

**6. Information displayed:** name, masked mobile/email, source, product, amount, score and reasons, status, owner, branch, next follow-up, assignment history, duplicate flags, consent records.

**7. Business example:** A Facebook ad brings 40 leads overnight. Each is scored; Marathi-preferring leads go to the Marathi telecaller queue; two are flagged as duplicates of existing customers and wait for the manager's review.

**8. Expected outcome:** Every lead has an owner, a next step and a full history from first touch to conversion.

**9. Related modules:** Call queue, Tasks, Activity, Customers, Applications, Rules (routing), Lead sources, Connectors, Reports.

---

## 10. Call Queue (Telecaller workspace) — Available

**1. What is this module?** The Telecaller's working screen: the next best lead to call, the call outcome, and handover.

**2. Why do we need it?** Telecallers should spend their time talking, not searching for whom to call next.

**3. Who uses it?** Telecaller, RM, Team Manager, Branch Manager (hidden from the Owner and RM menus by design; the RM works leads from the Leads list).

**4. How does it work?**
1. The queue shows the caller's own leads and their queues' leads, sorted by best score or newest.
2. **Call** — if a telephony provider (such as Exotel) is connected, the platform rings the agent's phone and bridges the customer; otherwise the Telecaller dials on their own phone. Revealing the full number requires an active contact consent and is audited.
3. **Log outcome:** Connected/Interested, Not interested (with a reason), No answer, Busy, Switched off, Wrong number, Call back later (date and time required), Other.
4. "Not reached" outcomes count an attempt; "reached" outcomes move the lead to In progress.
5. **Hand over to RM** when the customer is interested.

**5. Important buttons and actions:** **Call**, **Call on phone**, **Log call / Log outcome**, **Hand over to RM**, sort (**Best score first**, **Newest first**), **Load latest**.

**6. Information displayed:** lead name, score badge, product, attempts, last outcome, next follow-up.

**7. Business example:** A Telecaller makes 80 calls; 50 are "No answer" (attempts counted, retried later), 5 request call-backs (reminder tasks created), 3 are interested and handed to RMs.

**8. Expected outcome:** Higher contact rate and a clean handover to RMs.

**9. Related modules:** Leads, Tasks, Activity, Telephony settings, Messaging.

---

## 11. Customer Management (Customer Profiles) — Available

**1. What is this module?** The borrower record. A customer is created when a lead is converted (or directly by an RM).

**2. Why do we need it?** One profile per borrower, reused across loans, with consents and history in one place.

**3. Who uses it?** Read: Owner, Branch Manager, Team Manager, RM, Loan Operations, Compliance. Create: RM. Update: RM, Loan Operations. Reveal sensitive identity fields: Owner, Loan Operations.

**4. How does it work?** The profile has tabs **Profile**, **Identity**, **Addresses**, plus **Applications** and **Consents**. Identity numbers are stored encrypted and shown masked. The **Consents** page records and lists every consent (purpose, channel, time, notice version). A credit bureau card appears for users allowed to see credit reports.

**5. Important buttons and actions:** **Edit Profile**, **Edit name and branch**, **Manage Consents / + Record New Consent**, **Send upload link** (when Document sharing is on), **View Customer Grievances →**.

**6. Information displayed:** name, party type (Individual/Entity), branch, masked contact and identity, addresses, linked applications, consent register, credit summary.

**7. Business example:** A repeat customer wants a top-up loan. The RM opens the existing profile; consents and documents history are already there.

**8. Expected outcome:** No duplicate borrower records; consent is always provable.

**9. Related modules:** Leads, Applications, Privacy and consent, Credit report, Grievances, Document sharing.

---

## 12. Messaging — Available

**1. What is this module?** Sending SMS, WhatsApp and email to leads and customers from approved templates, plus automated "drip" campaigns.

**2. Why do we need it?** Consistent, compliant communication without staff using personal phones.

**3. Who uses it?** Send: Owner, Branch Manager, Team Manager, RM, Telecaller, Loan Operations. Manage templates: Owner.

**4. How does it work?** Templates are drafted and **approved** before use. Every send passes a **send guard**: the customer's consent, opt-out, **quiet hours** and hourly caps. Delivery status is tracked. Campaigns send a series of messages to a group and can be paused.

**5. Important buttons and actions:** **New Template**, **Approve**, **Add Variable**, campaign **Edit / Pause / Who is in it**, tabs **Campaigns**, **Delivery History**, **Dispatch & Send Guard**, **Message Templates**.

**6. Information displayed:** templates and their status, delivery history (sent, delivered, failed), campaign enrolments.

**7. Business example:** A stage message "Your file has been submitted to the lender" goes automatically on WhatsApp, but not at 10 pm, because quiet hours hold it until morning.

**8. Expected outcome:** Professional, consent-respecting communication with a record of every message.

**9. Related modules:** Leads, Customers, Applications, Integrations (Twilio, Resend, WhatsApp), Privacy and consent.

> Real sending depends on the tenant's connected providers (SMS/WhatsApp/email). Confirm which are connected in your demo environment.

---

## 13. Complaint Management (Grievances) — Available

**1. What is this module?** A register of customer complaints with an owner, due date and resolution.

**2. Why do we need it?** Regulators and lenders expect every complaint to be acknowledged, tracked and closed with a written resolution.

**3. Who uses it?** Raise: Owner, Branch Manager, Team Manager, RM, Telecaller, Compliance. Manage: Owner, Branch Manager, Team Manager, Compliance.

**4. How does it work?**
1. Record the complaint against a **lead** or a **loan application**: channel (phone, email, branch, web, lender, other), category (service, process, charges, collection, data privacy, other), description.
2. The complaint gets an acknowledgement reference.
3. Assign an owner, set a due date, **Start work** (In progress).
4. If the lender is involved, **Refer** it to the lender with their reference.
5. **Resolve complaint** with a written resolution; **Reopen** with a reason if the customer is not satisfied.

**5. Important buttons and actions:** **Record**, **Start work**, **Refer / Clear referral**, **Resolve complaint**, **Reopen complaint**, **Save**.

**6. Information displayed:** acknowledgement reference, category, status (Open, In progress, Resolved), owner, due date, lender referral, resolution.

**7. Business example:** A customer complains about a processing fee. Compliance records it, refers it to the lender with their reference, and resolves it when the lender refunds the fee.

**8. Expected outcome:** Every complaint is tracked to closure with evidence.

**9. Related modules:** Leads, Applications, Customer feedback (low scores can be raised as complaints), Reports, Audit.

---

# C. Loan origination

## 14. Loan / Application Management — Available

**1. What is this module?** The **loan file**. It holds the loan request, the applicants (co-applicant, guarantor), the product, documents, eligibility, lender matches, fee disclosure, lender submissions, sanction and disbursement.

**2. Why do we need it?** It turns a qualified customer into a file a lender can decide on, and shows exactly where that file is.

**3. Who uses it?** Read: Owner, Branch Manager, Team Manager, RM, Loan Operations, Compliance. Create: RM. Review (move between stages): Loan Operations, Branch Manager.

**4. How does it work?** A **journey stepper** across the top shows seven stages: **Draft → Documents → Credit review → Ready → With lender → Sanctioned → Disbursed**.
1. **Draft:** loan amount, tenure, purpose; choose the **product** (and variant such as balance transfer, top-up, insurance).
2. **Documents:** choosing the product creates the **document checklist** from the rules (for example Aadhaar, PAN, bank statement, 3 salary slips).
3. **Credit review:** once every required document is accepted, the file moves to review. Run **lender match** (which lenders will take it, for how much, at what EMI and FOIR), **eligibility**, and, where switched on, the **automatic credit review** that ticks each check and marks the file Ready only when all pass.
4. **Ready for submission:** record the **fee and interest disclosure** to the customer (required before submission).
5. **With lender / Sanctioned / Disbursed:** these move automatically from the lender case and the sanction module ("roll-up").
6. Side actions: put **on hold** with a reason, **send back for rework**, **withdraw**, **cancel** with a reason, **reopen**, **close**. A **status link** can be shared with the customer so they can check progress without logging in.

**5. Important buttons and actions:** product selection and **Save & next**, **Verify & next**, **Run lender match** / eligibility run, **Override** (eligibility, with reason, where permitted), **Record disclosure**, **Share status link**, **Send back for rework**, **Send back to review**, hold / withdraw / cancel / reopen / close, **New application** (from an existing customer).

**6. Information displayed:** application reference (APP-XXXXXX), applicants, loan request, product, current stage and checklist, lender matches with EMI and FOIR, disclosure, lender cases, sanction, tranches, full **status history**.

**7. Business example:** Priya (RM) converts a salaried customer asking for ₹3,00,000. She picks "Personal Loan A"; the checklist appears; after documents are accepted, lender match shows two eligible lenders with EMIs of about ₹9,964.

**8. Expected outcome:** Every file follows the same controlled path; nobody can submit an incomplete file.

**9. Related modules:** Leads, Customers, Documents, Verification, Lender cases, Sanction and disbursement, Products, Rules, Commission.

---

## 15. Document Management — Available

**1. What is this module?** The document checklist and the review workbench for each loan file.

**2. Why do we need it?** Lenders reject incomplete or wrong documents. The DSA needs one place to collect, check and prove documents — safely.

**3. Who uses it?** Upload: RM, Loan Operations. Review (accept/reject) and waive: Loan Operations. View: Owner, Branch Manager, RM, Compliance.

**4. How does it work?**
1. The checklist is generated from the product's rules; each item is mandatory or optional.
2. Upload a file (PDF, JPEG, PNG only). The server checks the real file type and runs a **malware scan**; bad files are refused or held.
3. **Aadhaar** is accepted only as an image so the first 8 digits can be **masked automatically before the image is stored**.
4. The reviewer **accepts** or **rejects** each file with a reason (illegible, expired, mismatch, incomplete, wrong document, other). A rejected item asks for a new version.
5. **Maker-checker:** the person who uploaded a file cannot accept it — another person must.
6. Items can be **waived** or marked **not applicable** with a reason.
7. When all mandatory items are accepted, waived or not applicable, the file can move on.

**5. Important buttons and actions:** upload, **View**, **Download** (time-limited signed link), **Details** (scan status, extracted fields), **Review** (accept/reject), **Waive**, **Close checklist**, **Document types** (settings).

**6. Information displayed:** each item's status (Pending, Submitted, Accepted, Rejected, Waived, Not applicable, Expired), versions, uploader, reviewer, reason, a counter "x of y required documents still to be accepted".

**7. Business example:** Salary slip 3 is blurry; Loan Ops rejects it as "Illegible". The RM uploads a clear copy; a second Loan Ops user accepts it; the file moves to credit review.

**8. Expected outcome:** Clean, complete, privacy-safe document sets.

**9. Related modules:** Applications, Document sharing, Verification, Lender cases (the package is built from accepted documents).

> **Fixed this week:** the review comment now refuses PAN/Aadhaar/account numbers (finding F-06, fixed in the latest commit).

---

## 16. Document Sharing — Partly available

**1. What is this module?** Two things: (a) **Customer upload links** — a secure link with a one-time code so the customer uploads documents themselves; (b) **Case share packages** — time-limited sharing of a case with a lender, co-lender, partner or auditor for a stated purpose.

**2. Why do we need it?** Customers stop sending documents on WhatsApp; sharing outside the company is controlled and expires.

**3. Who uses it?** RM, Loan Operations.

**4. How does it work?** Create a link for 24 hours, 48 hours, 72 hours or 7 days; the customer verifies with a code (attempts are limited and lock the link); uploads go into the checklist. Share packages record the recipient type and purpose and can be revoked.

**5. Important buttons and actions:** **Send upload link**, **Copy**, **Revoke**, tabs **Customer Upload Links** and **Case Share Packages**.

**6. Information displayed:** link status (Active, Completed, Locked, Expired, Revoked), expiry, share recipient and purpose.

**7. Business example:** A self-employed customer gets a 48-hour link and uploads two years of ITR from home.

**8. Expected outcome:** Faster document collection with no files on personal phones.

**9. Related modules:** Documents, Customers, Privacy (data-sharing inventory).

> **Honest note:** Customer upload links are switched off in the current demo tenant ("Customer upload links are switched off for now"), and their file storage is still local rather than cloud storage. Show this module as "built, being enabled".

---

## 17. Verification and Verification Workbench — Available

**1. What is this module?** Recording checks on the applicant: identity, address, employment, bank account, PAN, GST, ITR, bank statement, credit bureau and manual review.

**2. Why do we need it?** To catch mismatches and fraud before the file reaches the lender, and keep proof of what was checked.

**3. Who uses it?** Loan Operations performs and completes checks; Owner, Branch Manager and Compliance can view the list. (In older setups a separate Document Verifier role existed; it has been merged into Loan Operations.)

**4. How does it work?**
1. A check needs the customer's **VERIFICATION_CHECK consent** first — without it, the platform refuses.
2. Choose the check type and method (manual review, automated provider), record the result: **Verified**, **Rejected** (with defect reason), **Flagged**, **Inconclusive** or **Waived**.
3. The **workbench** is the reviewer's queue with document viewer and attestation.

**5. Important buttons and actions:** **Perform First Check**, **Record consent**, **Submit Attestation**, **Submit Final Verdict**, **Open Application & View Documents**, **Refer to Credit Underwriting**, filters, **Reset Filters**.

**6. Information displayed:** check type, subject, priority, status (Initiated, Assigned, In progress, Verified, Rejected, Waived, Cancelled), result, reason, who and when.

**7. Business example:** Employment check on a salaried applicant comes back "Verified (Pass)"; the file proceeds to lender match.

**8. Expected outcome:** Documented, consent-backed verification on every file.

**9. Related modules:** Documents, Applications, Credit report, Negative list (fraud), Audit.

---

## 18. Credit Report Management (Credit Bureau) — Partly available

**1. What is this module?** A soft pull of the customer's credit bureau summary, shown on the customer.

**2. Why do we need it?** To check eligibility before submitting, so the DSA doesn't waste a lender login on a customer with poor credit.

**3. Who uses it?** Pull: Loan Operations (and roles granted `credit_report.pull`). Read: roles with `credit_report.read` (RM, Loan Operations).

**4. How does it work?** Requires a **BUREAU_PULL consent** naming the bureau. The platform sends name, PAN and date of birth to the bureau **without storing them**, and keeps only the summary: score, accounts, monthly EMI, days past due, enquiries. Repeat pulls within 24 hours reuse the last result. A failure never invents a score.

**5. Important buttons and actions:** start a pull, **Try again**, **Stop this pull**.

**6. Information displayed:** score, active accounts, total EMI, delinquency (days past due), recent enquiries, pull date.

**7. Business example:** Before submitting, Loan Ops pulls the report: score 750, EMIs ₹0 — the file goes to lender match.

**8. Expected outcome:** Better first-time approval rate.

**9. Related modules:** Customers, Verification, Applications (lender match uses bureau score), Privacy and consent.

> **Honest note:** Open defect **O-01** — an RM gets "not found" on credit reports of their own customers, while Loan Operations sees them. Demo this with a Loan Operations login. A bureau connection must be configured for live pulls.

---

## 19. Lender Case Management (lender submissions / "logins") — Available

**1. What is this module?** A **lender case** is one submission of an application to one lender. A file can go to several lenders.

**2. Why do we need it?** To track each lender's status, queries and decision separately, and keep the exact package that was sent.

**3. Who uses it?** Submit and update status: Loan Operations. Read: Owner, Branch Manager, Loan Operations (and others with lender-case read).

**4. How does it work?**
1. **+ New Lender Attempt:** choose lender, DSA code and product version → case in **Draft**.
2. **Build package:** the platform checks (a) an active **SHARE_WITH_LENDER consent for that lender**, (b) all mandatory documents accepted, (c) the **fee disclosure** recorded. Then it **freezes** the package (Package ready). The package can be downloaded as one merged PDF in the lender's order where the lender's profile asks for it.
3. **Submit:** channel (Portal, Email, API, Physical) and lender reference → **Submitted**. The application moves to **With lender** automatically.
4. **Query / Respond to Query** — record the lender's questions and answers.
5. **Update Status:** Under processing → Sanctioned, or Rejected (with reason: policy, income/FOIR, credit, documentation, location, customer declined, other), or Withdrawn.
6. Sanction cascades to the application automatically. If **every** case for a file is rejected/withdrawn, the application becomes Rejected/Withdrawn.
7. Lender fees (expected, paid, refunded, waived) can be tracked on the case.

**5. Important buttons and actions:** **+ New Lender Attempt**, build package, **Submit**, **Query**, **Respond to Query**, **Update Status**, **Disbursement**, **Mark paid / Refund** (fees), **Refresh**.

**6. Information displayed:** lender, product, channel, reference, status, query history, frozen package, dedupe results, lender API status badge (for API lenders), fees.

**7. Business example:** A file is sent to Lender A and Lender B. Lender A raises a query on income; Lender B rejects on FOIR. Lender A sanctions after the query is answered; the application becomes Sanctioned.

**8. Expected outcome:** Full visibility of every lender submission and decision.

**9. Related modules:** Applications, Documents, Lenders, Sanction and disbursement, Lender emails, Privacy (data sharing inventory), Reports.

> **Honest note:** The "Update Status" list still offers Disbursed/Partly disbursed directly (finding F-08); in the demo, record disbursements through Sanction and disbursement instead.

---

## 20. Lender Emails — Available (needs an inbox connected)

**1. What is this module?** Lenders email status updates; the platform reads them against each lender's rules and suggests the status change.

**2. Why do we need it?** Ops teams spend hours reading lender emails and updating files by hand.

**3. Who uses it?** Loan Operations, Owner (with integration rights).

**4. How does it work?** A signed inbound email feed is matched to a case (under processing, query raised, sanctioned, rejected). Clear matches are applied; others wait here for a person to **Accept** or **Reject**.

**5. Important buttons and actions:** **Accept**, **Reject**.

**6. Information displayed:** lender, matched case, suggested status, state (Pending, Applied, Rejected).

**7. Business example:** "Case QA-REF-0001 sanctioned" arrives at 7 pm; at 9 am Ops accepts it in one click.

**8. Expected outcome:** Faster, more accurate lender status updates.

**9. Related modules:** Lender cases, Integrations.

---

## 21. Sanction and Disbursement — Available (one known defect)

**1. What is this module?** Recording the lender's sanction terms, the customer's Key Fact Statement receipt, post-sanction conditions, and each disbursement **tranche**.

**2. Why do we need it?** Sanction is not money. The DSA needs proof of terms, proof the customer received the KFS, and a verified record of every rupee disbursed — because commission depends on it.

**3. Who uses it?** Record sanction and tranche: Loan Operations, Branch Manager, Owner. **Verify** tranche: a different person (Branch Manager, Owner, Loan Operations, Finance Executive).

**4. How does it work?**
1. **Record sanction:** amount, tenure, rate (fixed or floating, with benchmark and spread), fees → sanction **Active** (can be Revised, Expired, Cancelled).
2. **KFS receipt:** how the customer received the Key Fact Statement (email, WhatsApp, SMS link, courier, in person).
3. **Post-sanction:** conditions, documents due before (OTC) or after (PDD) disbursal, eNACH, e-signed agreement.
4. **Record tranche:** amount and evidence document → **Recorded**.
5. **Verify tranche (maker-checker):** a different person chooses **VERIFY (Approve Disbursement)** or **RETURN (Reject / Send Back)** → **Verified** or **Returned**. Tranches can be **voided** with a reason.
6. A verified tranche triggers the **automatic commission calculation** (if the lender has an active commission plan).

**5. Important buttons and actions:** **Manage**, **Save Sanction**, **Record receipt**, record tranche, **Submit Decision**, **Void Tranche**, **Exception / Approve Exception**, **Confirm Cancellation**.

**6. Information displayed:** sanction terms and version, remaining limit, KFS receipt, conditions, tranches with status, who recorded and who verified.

**7. Business example:** Lender sanctions ₹2,80,000 for 36 months at 11.5%. First tranche ₹1,40,000 is recorded by Loan Ops and verified by the Branch Manager; Loan Ops sees "Creator cannot verify" on their own tranche.

**8. Expected outcome:** Trustworthy disbursement data that drives commission.

**9. Related modules:** Lender cases, Applications, Commission, Customer feedback, Reports (sanctioned-but-undisbursed).

> **Honest note:** Open defect **O-18** — the application and case show "Partly disbursed / Disbursed" as soon as a tranche is **recorded**, before it is verified. The tranche's evidence field also accepts any text (F-07). Business decision pending.

---

## 22. Lender Management — Available

**1. What is this module?** The directory of lenders the DSA works with: profile, type (Bank, NBFC, HFC), empanelment (DSA agreement validity), contacts matrix, lender policies and pack profiles.

**2. Why do we need it?** Ops needs the right contact and the right DSA code; an expired empanelment must stop new submissions.

**3. Who uses it?** Manage: Owner. Read: Branch Manager, Loan Operations, Lender Policy Manager (and other roles where granted).

**4. How does it work?** Create lender → add **empanelment** (valid dates; can be renewed; expiry is tracked) → add contacts by level → set status Active / Paused / Terminated. Lender policies (eligibility rules per lender) are drafted and activated by the Lender Policy Manager and feed **lender match**.

**5. Important buttons and actions:** **Add Lender**, **Edit Profile**, **Add Empanelment**, **Renew**, **Manage Contacts / Save Contacts Matrix**, **Pause**, status changes.

**6. Information displayed:** lender profile, type, empanelment validity, contacts, policies, status.

**7. Business example:** Lender C's empanelment expires on 31 March. The Owner renews it before new files are blocked.

**8. Expected outcome:** Clean lender master data and policy-driven matching.

**9. Related modules:** Products, Lender cases, Rules, Commission (plans are per lender).

> **Honest note:** In the live tenant some roles cannot open the Lenders or Products screens although the business rule says all staff should (finding F-01, needs approval to change grants).

---

## 23. Product Management — Available

**1. What is this module?** The catalogue of loan products per lender (personal, business, MSME, LAP, home, vehicle, gold, education), with **versions**.

**2. Why do we need it?** The product decides the checklist, eligibility rules and commission. Versions keep old files on the terms they started with.

**3. Who uses it?** Manage: Owner. Read: roles granted `product.read`.

**4. How does it work?** **Add Loan Product** → **Create New Version** (amount range, tenure range, criteria) → **Publish New Version**; deactivate when no longer offered. An application must choose an **active, in-force** version.

**5. Important buttons and actions:** **Add Loan Product**, **Create New Version**, **Publish New Version**, **Deactivate**, **View**.

**6. Information displayed:** product, lender, category, versions with amount and tenure range, status.

**7. Business example:** Lender A changes its personal loan minimum to ₹50,000. A new version is published; files already in progress keep the old version.

**8. Expected outcome:** Every file uses the correct, current product terms.

**9. Related modules:** Lenders, Applications, Documents (checklist), Rules, Commission.

---

# D. Finance and settlement

## 24. Commission Management — Partly available

**1. What is this module?** What the **lender pays the DSA** for each disbursed loan, and what the DSA owes its **Connectors**.

**2. Why do we need it?** Commission is the DSA's revenue. Without tracking, money owed by lenders is never collected and sub-agent payouts are disputed.

**3. Who uses it?** Create/edit plans and calculate: Finance Executive, Owner. Approve plans: Owner.

**4. How does it work?**
1. **Commission plan** per lender (and product category): the qualifying event (disbursement, sanction or first EMI), the basis (disbursed amount, sanctioned amount or net loan), and **rate slabs**. A plan is created as **Draft** and must be **approved by someone other than its creator** (rule SOD-02) to become **Active**.
2. When a tranche is **verified**, the platform **automatically** prices it from the active plan. Manual calculation exists for corrections.
3. Each calculation moves through: Projected → Earned → Accrued → Partly received / Received → Closed (or Disputed, Reversed, Superseded).
4. A **connector payable** line is created for the Connector's share: Accrued → Eligible → In payout → Approved → Paid (or On hold, Reversed).
5. **Clawback:** if a sanction is cancelled soon after disbursal (within the plan's window, 90 days by default), the platform **proposes** a reversal; a second person must approve it (SOD-07).
6. **Recalculation proposals** correct past amounts with approval.

**5. Important buttons and actions:** **Add Commission Plan / Create Plan**, rate slabs, **Approve (SOD-02)**, **Retire**, **Calculate Commission / Execute Calculation**, **Clawback / Confirm Clawback**, **New Recalculation Proposal / Approve (SOD-07)**. Tabs: Commission Plans, Calculations & Connector Payables, Recalculation Proposals, Rate Slabs.

**6. Information displayed:** plans and slabs, calculations with status, payables per Connector, proposals.

**7. Business example:** Lender A pays 1.5% on disbursed amount. A ₹1,40,000 tranche is verified → commission of ₹2,100 is calculated automatically; the referring Connector's share becomes a payable.

**8. Expected outcome:** Every rupee of commission is calculated the same way and traceable to a disbursement.

**9. Related modules:** Sanction and disbursement, Payouts, Invoices, Reconciliation, Approvals, DSA dashboard cards.

> **Honest note:** In the current demo tenant the only plan for the test lender is a **Draft**, so commission, invoices and payouts could not run end to end in the browser. They are covered by automated tests. Approve a plan (by a second person) before demoing this.

---

## 25. Payout Management — Partly available

**1. What is this module?** Paying Connectors (sub-agents) their share of commission.

**2. Why do we need it?** Correct, approved, tax-deducted payouts keep partners loyal and the books clean.

**3. Who uses it?** Request: Finance Executive, Owner. Approve: Owner. Record payment: Owner (roles holding `payout.record_payment`).

**4. How does it work?**
1. **Create Payout Request** from a Connector's **Eligible** payables (disputed lines are excluded). Tax is worked out per line: **TDS (section 194H)** and **GST**, using the tenant's rates; the payout total is the net amount.
2. The request is **Submitted** and waits for approval. The creator or submitter **cannot approve it** (SOD-03). Approval requires a two-factor "step-up" code when MFA is on.
3. **Approved** requests go into a **bank batch**: **Generate Bank Batch** → **Download CSV** for the bank.
4. After the bank pays, **Record UTR** (bank reference) → **Payment recorded**; or **Mark Failed** → **Payment failed** (lines become eligible again).
5. Reconciliation can then mark it **Reconciled**.

**5. Important buttons and actions:** **Create Payout Request**, **Review**, **Approve for Payment**, **Reject Payout Request**, **Cancel**, **Generate Bank Batch**, **Download CSV**, **Record UTR / Record Payment**, **Mark Failed / Record Failure**.

**6. Information displayed:** Connector, lines, gross, GST, TDS, net, status, bank reference, TDS register.

**7. Business example:** Connector "Sharma Associates" has ₹42,000 eligible for November. Finance requests it; the Owner approves; the bank file is uploaded to net banking; the UTR is recorded.

**8. Expected outcome:** Controlled, auditable partner payouts with tax handled.

**9. Related modules:** Commission, Connectors, Connector portal, Approvals, Reconciliation, Invoices.

> **Honest note:** The platform does **not** move money by itself; there is no payment-gateway connection, and the automatic "disburse via gateway" action is deliberately refused. Payment happens in the bank, and the UTR is recorded here. Payout approval needs MFA to be switched on.

---

## 26. Invoices — Available

**1. What is this module?** GST invoices to lenders for commission (billing), and invoices from Connectors for payouts.

**2. Why do we need it?** Lenders pay against invoices; GST compliance needs a proper register.

**3. Who uses it?** Finance Executive (manage), Owner.

**4. How does it work?** Generate an invoice or statement (for example, a lender's commission for a month) → **Draft** → **Issue** → **Mark Paid**, or **Void**. Print or export for accounting.

**5. Important buttons and actions:** statement generator, **Issue**, **Mark Paid**, **Void**, **Details**, **Print / Export**. Tabs: Invoice Register, Statement Generator.

**6. Information displayed:** invoice number, direction (to lender / from Connector), period, amounts, GST, status.

**7. Business example:** On 1 December Finance generates November's invoice for Lender A from all earned commission lines and issues it.

**8. Expected outcome:** Commission is billed on time with a clean GST register.

**9. Related modules:** Commission, Reconciliation, Payouts.

---

## 27. Reconciliation — Available

**1. What is this module?** Matching what lenders actually paid (lender statements, bank statements) against what the platform says they owe.

**2. Why do we need it?** Lenders often pay short or late. Reconciliation finds the gap and the reason.

**3. Who uses it?** Finance Executive (and Owner for viewing).

**4. How does it work?** Import a lender statement (with a saved column mapping) or a bank feed (CSV, MT940) → automatic matching to commission lines → **Unmatched**, **Matched**, **Exception**, **Disputed** → resolve exceptions (resolved, written off, investigating) → raise disputes and holds → adjustments with second-person approval (SOD-07).

**5. Important buttons and actions:** run statement ingestion, **View Lines**, **Create Dispute & Hold**, **Confirm Resolution**, **Submit Proposal**, **Reconcile Payout with Bank Statement**. Tabs: Lender Statements, Commission Matches, Exceptions Workbench, Disputes & Holds, Adjustments, Bank Settlement.

**6. Information displayed:** statements and their status (imported, matched, partly matched, reconciled, failed), line matches, variances, disputes.

**7. Business example:** Lender B's statement pays ₹18,000 against ₹21,000 expected; the ₹3,000 variance shows as an exception and is disputed with the lender.

**8. Expected outcome:** No commission silently left uncollected.

**9. Related modules:** Commission, Invoices, Payouts, DSA dashboard "Commission earned vs received".

---

## 28. Incentive Management (Staff incentives and My incentives) — Available

**1. What is this module?** Monthly variable pay for **staff** (RMs, Telecallers and others), paid by slab of achievement against each person's **approved monthly target**.

**2. Why do we need it?** Transparent incentives motivate staff and end month-end arguments.

**3. Who uses it?** Plans and runs: Finance Executive (manage), Branch Manager (read own branch). Approve run: a person with incentive approval rights, **not** the person who prepared it (SOD-04). **My incentives:** every staff role that is paid incentives (not the Owner; not Compliance or Lender Policy Manager).

**4. How does it work?** Create a **plan** (role, slabs; fixed amount or percentage of disbursed amount) → after the month ends, **prepare a run** → adjust lines with a reason while it is a draft → **approve** → download the **payroll file** (CSV). Staff see their own approved lines in **My incentives**.

**5. Important buttons and actions:** plans (**Retire**), monthly runs (prepare, **Adjust**, approve, cancel, payroll file). Tabs: Plans, Monthly runs.

**6. Information displayed:** plan slabs, each person's target, achievement, incentive amount, adjustments, run status.

**7. Business example:** An RM with a ₹50 lakh disbursement target achieves ₹60 lakh (120%) and falls in the 110–130% slab.

**8. Expected outcome:** Fair, approved, auditable staff incentives.

**9. Related modules:** Targets, Performance, Users, Reports.

---

# E. Partners and operations

## 29. Connector Management (sub-agents / channel partners) — Available

**1. What is this module?** The register of **Connectors** — individuals or firms who refer customers to the DSA and earn a share of commission.

**2. Why do we need it?** Connectors bring a large share of leads. The DSA must onboard them properly (KYC, agreement, bank account), attribute leads fairly and pay them correctly. RBI rules for DSAs also expect training and undertakings from such agents.

**3. Who uses it?** Manage: Owner, Branch Manager. Read: RM, Finance Executive, Compliance (where granted). Bank-change approval: Owner, Finance Executive.

**4. How does it work?**
1. **+ Add Connector** (individual, proprietorship, partnership, Pvt Ltd, public Ltd, LLP) → **Draft**.
2. **Record KYC consent** → **Record KYC check** → **Activate on a verified check** → **Active**. Activation is refused if something is missing, and says what.
3. **Agreements** (commission share; split models) → **Create Agreement / Submit for Approval**.
4. **Bank account** with approval of changes; **tax profile** for TDS/GST.
5. **Compliance:** RBI undertaking, certification and training records.
6. **Invite Portal User** — gives the Connector a login to the Connector Portal.
7. **Attribution disputes:** when two parties claim the same customer — **Award Attribution to Claimant**, **Retain First Direct Connector**, **Dismiss as Organic Ingestion**.
8. **Suspend** (hold payouts and revoke portal) or **Terminate**.

**5. Important buttons and actions:** listed above, plus **Apply Transition**, **Submit Ruling**, **Raise dispute**, **Request Payout**.

**6. Information displayed:** directory, status (Draft, Pending verification, Active, Suspended, Terminated), referrals, activity, earnings, verification, bank accounts, agreements, portal users.

**7. Business example:** A local insurance agent joins as a Connector. KYC is checked, an agreement for 40% share is approved, and he gets a portal login to submit referrals.

**8. Expected outcome:** A compliant, well-run partner network.

**9. Related modules:** Connector portal, Partner portal settings, Leads, Commission, Payouts, Invoices.

---

## 30. Connector Portal and Partner Self-Onboarding — Available (some parts off by default)

**1. What is this module?** A separate, limited website for Connectors.

**2. Why do we need it?** Partners can submit referrals and check earnings themselves, instead of calling the DSA office.

**3. Who uses it?** Connector logins only. The Owner controls the switch and sections under **Settings → Partner portal**.

**4. How does it work?**
- **Referrals:** submit a customer — the customer must confirm a one-time code on their mobile (consent). Duplicates of open enquiries are refused.
- **My referral link and QR:** share on WhatsApp; enquiries through it are attributed to the Connector.
- **Statements:** expected, approved, paid, held, in-dispute amounts with lines.
- **Rate card:** their active agreement terms.
- **Payout request** (with step-up code) and **Disputes** on statement lines.
- **Self sign-up:** staff send a single-use invite link; the partner fills the form; a manager approves it, which creates the Connector and portal login.
- Connectors **never** see customer details beyond a masked name and a coarse status.

**5. Important buttons and actions:** submit referral, **Download QR**, **Send on WhatsApp**, copy referral link, request payout, raise dispute.

**6. Information displayed:** own referrals and their stage, own statements, own rate card.

**7. Business example:** A Connector shares his QR code at a housing society; 12 residents submit enquiries; each appears in his portal with progress.

**8. Expected outcome:** More partner-sourced leads with less office effort.

**9. Related modules:** Connectors, Leads, Commission, Payouts.

> **Honest note:** Partner document upload stays off until a document type is approved for partners and a malware scanner is connected.

---

## 31. Workforce (Attendance) — Available

**1. What is this module?** Staff attendance and availability (available, busy, off duty, on leave).

**2. Why do we need it?** Managers need to know who is working before allocating leads.

**3. Who uses it?** Owner, Branch Manager, Team Manager (manage); staff see their own attendance.

**4. How does it work?** Tabs **My attendance** and **Team**.

**5. Important buttons and actions:** attendance entries, team view.

**6. Information displayed:** attendance and availability per person.

**7. Business example:** Two Telecallers are on leave; the manager moves their call-backs to the team queue.

**8. Expected outcome:** Work is given to people who are actually available.

**9. Related modules:** Users, Teams, Tasks, Field visits.

---

# F. Analytics

## 32. Performance Dashboard, Targets and Leaderboard — Available

**1. What is this module?** Targets for staff and branches, performance against them, and a ranking.

**2. Why do we need it?** What gets measured gets done.

**3. Who uses it?** Owner and Branch Manager (in the live tenant).

**4. How does it work?** **Create Target** (user/agent, branch or product; metric such as lead count, sanction count, disbursement amount; period) → **Pending approval** → **Approve** or **Reject** (a changed target supersedes the old one, with **History**). The Performance dashboard shows achievement by period (month, quarter) with **Drill Down** to branch and person; the Leaderboard ranks people (a ranking can be held pending approval when guardrails flag it).

**5. Important buttons and actions:** **Create Target**, **Approve**, **Reject / Confirm Rejection**, **History**, period selector, **Drill Down**, **Reset Scope**.

**6. Information displayed:** target, achievement, percentage, rank, status.

**7. Business example:** The Pune branch has a ₹2 crore monthly disbursement target; by the 20th it is at 65%; the manager drills down to see which RMs are behind.

**8. Expected outcome:** Clear goals and early intervention.

**9. Related modules:** Staff incentives, Reports, Users, Branches.

---

## 33. Reports and Analytics (Reports & Catalogue) — Available

**1. What is this module?** The report library, standard MIS extracts, exports and scheduled reports.

**2. Why do we need it?** Owners, lenders and auditors ask for standard reports every week.

**3. Who uses it?** Owner, Branch Manager, Compliance (with report rights).

**4. How does it work?** Tabs: **Multi-Category Dashboards**, **Report Catalogue & Runner**, **Standard MIS extracts**, **Exports & Schedules**, **Metric Registry**, **Daily Control Totals**. The five standard MIS extracts are: **Raw-data MIS**, **Work-in-progress tracker**, **Sanctioned but undisbursed**, **Go / No-Go**, **Reject-reason analysis**. Extracts download as CSV with mobile and email masked, filtered by date and lender, and limited to the reader's scope. Schedules can run daily, weekly or monthly.

**5. Important buttons and actions:** run report, **Download**, **New Export**, **New Schedule / Save schedule**, **Delete** schedule, **View AST** (formula).

**6. Information displayed:** report outputs, export history, schedules, metric definitions.

**7. Business example:** Every Monday at 8 am the Owner receives the work-in-progress tracker to review stuck files with the team.

**8. Expected outcome:** Standard, repeatable reporting without Excel effort.

**9. Related modules:** all operational modules; Customer feedback; Dashboards.

---

## 34. Customer Feedback — Available (switch per tenant)

**1. What is this module?** One question to each customer after disbursement, a report, and a review list for low scores.

**2. Why do we need it?** Service quality and early warning of complaints.

**3. Who uses it?** Owner, Branch Manager, Compliance (report); Owner (settings).

**4. How does it work?** When an application becomes Disbursed, a feedback request is booked for a set delay; it is sent by WhatsApp, then SMS, then email (following consent and quiet hours); the customer answers through a single-use link; a low score with a comment lands in **Low scores** to review or **raise as a complaint**.

**5. Important buttons and actions:** tabs **Report**, **Low scores**, **Settings**; **Open the complaint**, **View application**, dismiss.

**6. Information displayed:** scores by branch, RM and lender; low-score comments.

**7. Business example:** A customer scores 2/5 with "too many document requests"; the manager raises it as a complaint and coaches the RM.

**8. Expected outcome:** Measurable customer satisfaction.

**9. Related modules:** Sanction and disbursement, Messaging, Grievances, Reports.

---

# G. Rules and automation

## 35. Business Rules (Rule sets and Decisions) — Available

**1. What is this module?** The "rule engine" that makes consistent decisions: lead routing, duplicate decisions, document checklists, eligibility.

**2. Why do we need it?** Business rules change often. They should be changed by authorised people with approval, not by developers, and every decision should be explainable.

**3. Who uses it?** Lender Policy Manager (author, simulate, approve, publish, suspend). The Owner can approve.

**4. How does it work?** **New Rule Set** → **New Draft Version** → edit rules → run test cases and simulations → submit for approval → a **different person** approves (SOD-01) → **Publish to Production**. Older versions can be reinstated. Every decision the engine makes is stored in **Decisions** (execution logs) with its inputs and result.

**5. Important buttons and actions:** **New Rule Set**, **New Draft Version**, **Publish to Production**, **Reinstate Version**, review (**APPROVE**, **REQUEST_CHANGES**, **REJECT**), **View Execution Logs**.

**6. Information displayed:** rule sets, versions and their status (draft, active, archived), decision records with result (OK, no match, unknown, error).

**7. Business example:** The Owner wants Hindi-speaking leads routed to the Lucknow team. The Policy Manager drafts the rule, tests it, a second person approves, and it goes live without a software release.

**8. Expected outcome:** Controlled, auditable business logic.

**9. Related modules:** Leads (routing, dedupe), Documents (checklist), Applications (eligibility), Lenders (policies), Audit.

---

## 36. Automation Rules — Available

**1. What is this module?** Workflows that run automatically on an event, a schedule, a timer or a status change (for example: when a lead is created, create a task; every morning, remind owners of stale files).

**2. Why do we need it?** Removes repetitive manual steps.

**3. Who uses it?** Owner (author, approve, operate).

**4. How does it work?** **Create Draft** → choose trigger (EVENT, SCHEDULE, TIMER, WATCH, MANUAL) and target (lead, customer, application, lender case, task, verification) → add steps → **Dry Run** (simulate) → submit for review → **APPROVE (Publish to Active)** → runs are logged; failed runs go to a dead-letter list to **Retry** or **Skip**.

**5. Important buttons and actions:** **Create Draft**, **Draft New Version**, **+ Add step**, **Dry Run**, **Live Run**, **Submit Review**, approve/reject, **Retry**, **Skip**.

**6. Information displayed:** definitions, versions, execution history, step results, dead letters.

**7. Business example:** "If a file stays in Documents pending for 3 days, create a task for the RM." 

**8. Expected outcome:** Fewer forgotten follow-ups, consistent process.

**9. Related modules:** Tasks, Leads, Applications, Lender cases.

---

# H. Governance, compliance and administration

## 37. User Management — Available

**1. What is this module?** The staff directory: invite, edit, suspend, reactivate, delete, assign roles and scope.

**2. Why do we need it?** People join, move and leave. Access must follow them immediately.

**3. Who uses it?** Owner, Branch Manager (for their branch).

**4. How does it work?** **+ Add New User** → invitation email (can be resent) → user sets password → **Assign Role** with a **scope**: **Branch** (only assigned branches) or **Tenant** (whole organisation). **Suspend Account** blocks login at once; **Activate** restores it.

**5. Important buttons and actions:** **+ Add New User / Create Staff User**, resend invitation, **Assign Role**, **Remove** role, **Suspend Account**, **Activate Account**, **Delete Account**, **Save Profile Changes**. Tabs: Profile Settings, Account Status, Audit & Details.

**6. Information displayed:** name, email, branch, roles and scope, status (Invited, Active, Suspended, Deactivated, Deleted), availability.

**7. Business example:** An RM resigns. The Branch Manager suspends her account at 5 pm; her leads are reassigned the next morning.

**8. Expected outcome:** Access always matches the current team.

**9. Related modules:** Roles, Teams, Branches, Workforce, Audit.

---

## 38. Role and Permission Management (Access Control) — Available

**1. What is this module?** Roles (job profiles) and the permissions each role holds.

**2. Why do we need it?** So each job sees and does only what it should.

**3. Who uses it?** Owner.

**4. How does it work?** Standard roles come ready-made and cannot be changed through the screen (they are maintained by Qloax). A tenant that needs something different creates a **custom role** and picks permissions from the catalogue. The **Permissions Matrix** shows every role against every permission. New organisations can start with a **"Small DSA" starter** (Owner, RM, Telecaller, Loan Operations, Finance Executive).

**5. Important buttons and actions:** **+ Create Role**, **Configure**, **Delete Role**, **View Permissions Catalog**.

**6. Information displayed:** roles, permission counts, the matrix.

**7. Business example:** The DSA wants a "Senior Telecaller" who can also qualify leads. The Owner creates a custom role with the Telecaller permissions plus "qualify lead".

**8. Expected outcome:** Precise, documented access control.

**9. Related modules:** Users, Audit, every module.

---

## 39. Organisation, Branches, Teams and Work Queues — Available

**1. What is this module?** The structure of the business.

**2. Why do we need it?** Routing, data visibility, targets and reports all depend on branches and teams.

**3. Who uses it?** Owner (organisation, branches); Owner and Branch Manager (teams, queues).

**4. How does it work?** **Organisation profile**; **Branches** (create, edit, deactivate); **Teams** (members, manager); **Work queues** (shared queues for leads or tasks, with members and record types).

**5. Important buttons and actions:** **Create**, **Edit**, **Save details**, **Save members**, **Activate / Deactivate**.

**6. Information displayed:** organisation details, branch list, teams with members, queues.

**7. Business example:** A new branch opens in Nashik; the Owner creates the branch, a team and a queue; leads with Nashik pincodes route there.

**8. Expected outcome:** The platform mirrors the real organisation.

**9. Related modules:** Users, Leads (routing), Reports, Targets.

---

## 40. Configuration, Integrations, Lead Sources and Telephony — Available

**1. What is this module?** Business settings and connections to outside services.

**2. Why do we need it?** Each DSA has its own SLAs, business hours, providers and ad sources.

**3. Who uses it?** Owner.

**4. How does it work?**
- **Configuration & SLA:** SLAs, business hours, routing settings, document types.
- **Integrations:** SMS, WhatsApp, email, bureau, KYC, OCR, fraud vendor, lender APIs, telephony; status Active, Inactive, Degraded, Suspended.
- **Lead sources:** webhooks for Facebook, Google Ads, JustDial that create scored leads.
- **Telephony:** which phone each user takes calls on.

**5. Important buttons and actions:** edit settings, connect/disable integrations, map lead sources, map agent numbers.

**6. Information displayed:** current settings and integration health.

**7. Business example:** The DSA starts Google Ads; the Owner adds the lead-source webhook; ad leads now arrive with source "Google Ads" and are scored.

**8. Expected outcome:** The platform fits the DSA's own operating model.

**9. Related modules:** Leads, Messaging, Verification, Lender cases.

---

## 41. Audit Management and Evidence Pack Export — Partly available

**1. What is this module?** The tamper-evident log of who did what, when, and what changed.

**2. Why do we need it?** Lenders, RBI inspections and internal investigations need proof.

**3. Who uses it?** Owner, Compliance (read, seal, export evidence).

**4. How does it work?** Every important action writes an audit event in the same step as the change (lead created, status changed, document reviewed, consent granted, lender case submitted, sanction recorded and more). Events are **sealed** into a cryptographic hash chain; **Verify Chain** checks integrity; **Export Evidence Pack** bundles events and rule decisions for an inspection.

**5. Important buttons and actions:** **Search**, filters by entity (application, customer, lead, role, rule set, user, configuration), **Reset**, view **Structured / Raw JSON**, field-by-field diff, **Seal Chain**, **Verify Chain Integrity**, **Generate / Export Evidence Pack**.

**6. Information displayed:** event, actor, time, entity, before and after values.

**7. Business example:** A lender asks who approved a disbursement on 3 November. Compliance filters the application and shows the tranche verification by the Branch Manager at 12:13.

**8. Expected outcome:** Proof on demand.

**9. Related modules:** every module; Privacy and consent.

> **Honest note:** Sealing works. **Verify Chain** currently can report a false "BROKEN_CHAIN" (O-13), and the **evidence pack download** returns a receipt instead of the full pack (O-14). Both await approval of a fix. In a demo, show **Search**, the change diff and **Seal Chain**; avoid **Verify Chain**.

---

## 42. Compliance Management: Privacy and Consent, Data-Breach Register — Available

**1. What is this module?** The privacy control room for the **DPDP Act 2023**.

**2. Why do we need it?** A DSA handles sensitive personal data and shares it with lenders. It must prove consent, honour customer rights, keep data only as long as allowed and report breaches.

**3. Who uses it?** Compliance (manage), Owner and Branch Manager (read); the **Data-Breach Register needs privacy-manage rights** (Compliance), not the Owner.

**4. How does it work?** Tabs:
- **Consent Verification Auditor** — consent records by purpose: Contact, Loan processing, Share with lender, Verification check, Marketing, Bank statement analysis, Bureau pull, Call recording, Account Aggregator.
- **Data Sharing Inventory** — every time data went to a lender: recipient, purpose, channel, time, consent used, fields shared (**Inspect Manifest**).
- **Data-Principal Rights (DSR)** — customer requests (access, correction, erasure): Received → In progress → Completed or Rejected, due in 30 days.
- **Retention** — how long each data class is kept (never below the platform minimum; changes need step-up).
- **Data Classification & Masking** — which fields are sensitive and how they are masked.
- **Data Breaches (DPDP)** — record a breach as soon as it is known; Detected → Contained → Closed; track notices to the Data Protection Board (detailed report within 72 hours), affected customers and lenders.

**5. Important buttons and actions:** **Record**, **Inspect Manifest**, **Refresh Metrics**, DSR status changes, retention edits, breach record and updates.

**6. Information displayed:** as above.

**7. Business example:** A customer asks what data the DSA shared about him. Compliance opens the Data Sharing Inventory and shows the one submission to Lender A, with the consent reference and the fields shared.

**8. Expected outcome:** Demonstrable DPDP compliance.

**9. Related modules:** Customers (consents), Lender cases, Audit, Negative list.

> Note: the Owner can see the Data Breaches tab but every breach action is refused for them (finding F-04: the tab should be hidden).

---

## 43. Negative List (Fraud and Risk Check) — Available

**1. What is this module?** A list of mobile numbers, emails, PANs and employers the organisation will not take on, plus an automatic fraud and risk check on applications. (Opened at `/fraud/negative-list`; it has no menu entry yet.)

**2. Why do we need it?** To stop known fraudsters and repeated bad applications early.

**3. Who uses it?** Owner, Compliance (read and override); Loan Operations (read).

**4. How does it work?** The check compares an application with others from the last 30 days, with the negative list, and with KYC name results, and asks a fraud vendor if one is connected and the customer consented. A **High** result puts the application **on hold** with the reason. An authorised person can **override** with a reason.

**5. Important buttons and actions:** **Add to the list**, filters, **Override…**, **Retry**.

**6. Information displayed:** list entries, check results (risk band, reasons, counts — no personal values stored).

**7. Business example:** An applicant's employer is on the negative list for fake salary slips; the file is held automatically for review.

**8. Expected outcome:** Lower fraud and fewer lender complaints.

**9. Related modules:** Applications, Verification, Audit.

---

## 44. Import and Export — Available

**1. What is this module?** Bulk import of existing data (leads, customers, applications, lender case statuses from a daily bank sheet) and data exports.

**2. Why do we need it?** A DSA moving from Excel can bring its history in on day one.

**3. Who uses it?** Owner (import, undo import), Finance Executive (export).

**4. How does it work?** **Bulk Import Wizard:** choose CSV → **Upload & Parse Headers** → map columns (save mapping) → **Preview** and validate → **Commit Import Batch**; **Undo this import** if needed. **Data Exports:** customers, leads (masked), metrics, daily summaries, in CSV, Excel or JSON.

**5. Important buttons and actions:** as above, plus **Generate Export File**, **Download**, **Confirm Rollback**.

**6. Information displayed:** batch status (Uploaded, Parsed, Mapped, Validating, Ready, Committing, Completed, Failed, Rolled back), errors per row.

**7. Business example:** A DSA imports 3,000 active leads and 400 in-progress files from its old Excel tracker in an afternoon.

**8. Expected outcome:** Fast go-live without retyping.

**9. Related modules:** Leads, Customers, Applications, Lender cases, Reports.

---

## 45. Organization and Tenant Management (Platform Console, Qloax side) — Available

**1. What is this module?** The console Qloax uses to run all client organisations on the platform.

**2. Why do we need it?** To set up a new DSA client, switch modules on or off, and support them — without ever seeing their customer data.

**3. Who uses it?** Qloax **Platform Super Admin** and **Platform Support** only. Client staff never see it.

**4. How does it work?** Tabs: **Tenants** (create a tenant with "Owner only" or "Small DSA" starter roles; invite or resend the Owner invitation; activate, suspend, offboard), **Flags** (which modules a tenant has), **Master data**, **Jobs**, **Health**, **Support** (access requests the client approves), **Releases**.

**5. Important buttons and actions:** create tenant, module switches, owner invitation, support access request.

**6. Information displayed:** tenants, status, health, enabled modules.

**7. Business example:** Qloax onboards "Aditya Finserv" with the Small DSA starter; the Owner receives the invitation and starts configuring branches the same day.

**8. Expected outcome:** Fast, controlled onboarding; each client's data stays separate.

**9. Related modules:** Approvals (support access), Settings.

---

## 46. Settings and Profile Management — Available

**1. What is this module?** The **Settings** hub at the bottom of the menu (administrators only) and each person's **Account Security** page.

**2. Why do we need it?** One tidy place for administration, away from daily work.

**3. Who uses it?** Settings hub: Owner (and platform operators for their console). Account Security: everyone.

**4. How does it work?** The hub groups: **Organization & Structure**, **Users & Access Control**, **System & Integrations**, **Compliance & Security**, **My Account & Preferences**, and **Platform Operator** (Qloax only). It shows only the items the person may open.

**5. Important buttons and actions:** search within settings, open any section.

**6. Information displayed:** the categories and how many modules each person is authorised to use.

**7. Business example:** The Owner opens Settings → Users & Access Control → Users to add a new RM.

**8. Expected outcome:** Administration is quick and safe.

**9. Related modules:** all administration modules.

---

## 47. Field Mode and Installable App (mobile use) — Available

**1. What is this module?** The web application can be installed on a phone's home screen, and has a **Field mode** (`/field`) for staff working outside the office.

**2. Why do we need it?** RMs and field staff meet customers where mobile signal is weak.

**3. Who uses it?** Field staff (RMs, managers, telecallers on the move) — permissions are the same as in the office.

**4. How does it work?** In Field mode, **New lead** and **Log activity** are saved on the phone when there is no signal and sent automatically when the connection returns; each item is sent only once, even after retries. A sync bar shows what is waiting and anything the server refused. Documents can be captured with the **phone camera** (compressed before upload). Staff can opt in to **push notifications** (Android directly; iPhone after adding the app to the home screen).

**5. Important buttons and actions:** Install app (browser prompt), New lead, Log activity, camera capture, push opt-in.

**6. Information displayed:** the waiting queue, sync status, refusals.

**7. Business example:** An RM at a village site captures three leads offline; they appear in the CRM the moment she reaches the highway.

**8. Expected outcome:** No lead lost because of poor connectivity.

**9. Related modules:** Leads, Activity, Documents, Notifications.

---

## Where to verify (presenter only)

| Topic | File |
| --- | --- |
| Field mode, offline queue, camera, push | `apps/web/src/pwa/FieldPage.tsx`, `offline-queue.ts`, `CameraCaptureButton.tsx`, `push.ts` |
| Menu, screen rules, settings hub | `apps/web/src/shell/access.ts` |
| Lead states and transitions | `apps/api/src/modules/crm/leads/types.ts`, `state-machine.ts`, `telecalling.ts`, `lead-service.ts` (routing ~l.148, first-contact task ~l.647, conversion ~l.1389), `lead-score.ts`, `lead-dedupe.ts` |
| Call outcomes | `packages/contracts/src/activity.ts`, `telecalling.ts` |
| Application stages and transitions | `apps/api/src/modules/origination/applications/schemas.ts`, `transitions.ts`, `auto-review.ts`, `apps/web/src/features/applications/loan-file.ts` |
| Documents, checklist, maker-checker, Aadhaar masking | `origination/applications/documents.ts` (~l.670), `checklist-schemas.ts`, `aadhaar-mask.ts` |
| Lender cases, roll-up, consent and fee gates | `packages/contracts/src/lender-case.ts`, `origination/lender-cases/service.ts` (~l.155–190, ~l.1075) |
| Sanction, tranche maker-checker | `origination/sanctions/service.ts` (~l.497, ~l.619), `post-sanction-service.ts` |
| Commission, payouts, SOD rules | `packages/contracts/src/commission.ts`, `payouts.ts`; `apps/api/src/modules/finance/finance-service.ts`, `commission-subscriber.ts`, `clawback-subscriber.ts`, `partner-tax.ts`, `payment-gateway.ts` |
| Staff incentives | `finance/staff-incentives.ts` |
| Connectors, portal, partner sign-up | `packages/contracts/src/connector.ts`, `finance/connector-portal.ts`, `apps/api/src/modules/partner-portal/*` |
| Grievances | `apps/api/src/modules/crm/grievances/schemas.ts` |
| Privacy, breaches, DSR, retention | `apps/api/src/modules/compliance/*` |
| Audit, evidence pack | `apps/api/src/modules/audit/*` |
| Credit bureau | `origination/verifications/credit-report-service.ts` |
| Fraud check | `integrations/fraud/service.ts` |
| Notifications events | `crm/notifications/event-subscriber.ts` |
| MIS extracts | `packages/contracts/src/mis-reports.ts`, `reporting/mis/definitions.ts` |
| Open defects | `docs/QA/DSA-Manual-Testing/12-Final-QA-Sign-Off.md`, `E2E-RUN-REPORT-2026-12-11.md` |
