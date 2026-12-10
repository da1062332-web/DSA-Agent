# DSA CRM — Manual Test Cases: Dipanshu's 4 roles (5 logins)

> **Roles:** Branch manager, Team manager, Lender policy manager (maker and checker), Platform support
> **How to read it:** every step says what to do and gives the exact value to type. `Type:` means type it exactly. **Expect:** is the result you should see. **KNOWN ISSUE** marks something that behaved differently in the 2026-12-09 dry run.
> **Data rule:** synthetic data only. Never type a real PAN, Aadhaar, bank account number or personal mobile number.

## Before you start

- Run `npm run dev` from the repo root. Web is `http://localhost:5173`, API is `http://localhost:3000`.
- Open DevTools → Network so you can see 403 and 404 codes.
- Sign in at `/login`. To switch role use the avatar (top right) → **Sign out**.
- The database is shared. Keep the `QA-DP` prefix on everything you create, and do the clean-up at the end.
- The hosted project has no second factor, so rule approve and publish cannot pass step-up (see TC-POL-09).

---

## Role 1: Branch manager — `branchmgr@qloax.com`

### TC-BM-01 Home

1. Sign in with `branchmgr@qloax.com`. **Expect:** "Branch & Team Management Hub".
2. Click each range button: **Today**, **This Week**, **This Month**, **Quarter**, **All**. **Expect:** numbers refresh with no error.
3. **KNOWN ISSUE:** "Unassigned inbound leads" counts New leads that already have an owner. "Team queue backlog" shows 0 while Tasks → All Visible lists open tasks.

### TC-BM-02 Create a lead with consent

1. Go to `/leads` → **Create Lead**.
2. Type: Full Name `QA-DP Lead Alpha`
3. Type: Mobile Number `9000011101`
4. Type: Email `qa.dp.alpha@example.com`
5. Type: Pincode `400001`
6. Select: Product Category `PL`
7. Type: Indicative Amount `350000`
8. Select: Priority `Medium`
9. Select: Source `Walk-in`
10. Consent block. Select: Purpose `CONTACT`, Channel `IN_PERSON`. Type: Notice Version `v1`. Type: Evidence Reference `QA-DP-EVID-001`.
11. **Leave the consent checkbox unticked** and submit. **Expect:** blocked with a consent error.
12. Tick the consent checkbox and submit. **Expect:** lead created in state New, a first-contact task created, and in the list the mobile is masked as `+91 ****** 1101`.

### TC-BM-03 Duplicate lead

1. Create another lead with Full Name `QA-DP Lead Alpha Copy`, Mobile `9000011101`, Email `qa.dp.alpha.copy@example.com`, Pincode `400001`, Product `PL`, Amount `350000`, Source `Walk-in`, same consent values as TC-BM-02, checkbox ticked.
2. **Expect:** a duplicate warning, or an entry under **Duplicate reviews** (`/leads/duplicates`).

### TC-BM-04 Rejected free text

1. In the same form, in **Campaign**, Type: `ABCDE1234F` and submit. **Expect:** 422 or a form error, nothing saved.
2. Replace it with `123412341234`. **Expect:** rejected.
3. Replace it with `123456789012345`. **Expect:** rejected.
4. Replace it with `dob 01/01/1990`. **Expect:** rejected.
5. Replace it with `QA-DP-CAMPAIGN-DEC`. **Expect:** accepted.

### TC-BM-05 Reassign a lead

1. `/leads` → open `QA-DP Lead Alpha`.
2. Click **Reassign**. **Expect:** the **Reassign Lead** button is disabled until an owner is chosen.
3. In **Reassign to** pick `Qloax Telecaller`. Reason Code `Manual reassignment`. Leave "Move the lead's open tasks" ticked. Click **Reassign Lead**.
4. **Expect:** toast "Lead assigned", Assigned To shows Qloax Telecaller, Assigned By shows Qloax Branch Manager, and the history has a row "reassigned from …".
5. Reassign it back to the original owner (`Qloax Relationship Manager`).
6. **KNOWN ISSUE:** the owner list includes Owner and Tenant Admin users.

### TC-BM-06 Tasks

1. `/tasks`. **Expect:** tabs **Mine**, **Queues**, **All Visible**.
2. Click **All Visible**. **Expect:** a "First contact: QA-DP Lead Alpha" task, status OPEN.
3. Click **Complete** on that task. **Expect:** status changes to done.
4. **KNOWN GAP:** there is no task reassign control in the list.

### TC-BM-07 Targets and dual control (SOD-04)

1. `/targets` → **Create Target**.
2. Type: Period `2026-12`. Select: Dimension Type `Branch`. Select: Target Branch `MUM01 — Mumbai Central`. Select: Metric `Disbursement Amount (₹)`. Type: Target Value `5000000`. Click **Create Target**.
3. **Expect:** a row with Period 2026-12, Mumbai Central, ₹50,00,000, v1, **Pending Approval**, Created by Qloax Branch Manager.
4. **Expect (SOD-04):** **Approve** and **Reject** on that row are disabled, tooltip "Creator cannot self-approve target".
5. Create another with Period `2026-13`, same branch, Metric `Leads`, Value `10`. **Expect:** form error, nothing saved.
6. Create another with Period `2026-12`, same branch, Metric `Leads`, Value `-5`. **Expect:** form error.
7. Create another with Period `2026-Q4`, Branch `MUM01 — Mumbai Central`, Metric `Leads`, Value `50`. **Expect:** saved as Pending Approval.
8. Click tabs **Pending Approval**, **Approved**, **Superseded**, **Rejected**. **Expect:** each filters the list.
9. Cross-role: sign in as `owner@qloax.com` or `tenantadmin@qloax.com`, open `/targets`, click **Approve** on the 2026-12 target. **Expect:** status becomes Approved.
10. **KNOWN ISSUE:** the branch list shows branches other than Mumbai. The period field defaults to `2026-10`.

### TC-BM-08 Performance dashboard

1. `/performance`. **Expect:** it loads (can take about 10 seconds).
2. Select Period `2026 Q4 (Oct - Dec)`. **Expect:** lead intake, sanctions, disbursements and conversion rate match the lead list.
3. Click **Drill Down** on any user row. **Expect:** a detail view or filter.
4. **KNOWN ISSUE:** the period list has no November or December 2026, and the table lists users only.

### TC-BM-09 Branch users

1. `/users`. **Expect:** cards Total, Active, Invited, Suspended, and the staff table with masked email and mobile.
2. Set Status filter `ACTIVE`, click **Apply**. **Expect:** only active users. Click **Reset**.
3. Set Branch filter `Mumbai Central (MUM01)`, click **Apply**. **Expect:** filtered.
4. **Do not click Suspend.** Only note which rows show it. **KNOWN ISSUE:** Owner, Tenant Admin and your own row show **Suspend**.

### TC-BM-10 Commission and payout view

1. Home → "Commission earned vs received". **Expect:** Earned, Received, Short per month (currently ₹0).
2. `/staff-incentives` → **Monthly runs**, then **Plans**. **Expect:** "No months prepared yet" until a month is prepared.
3. `/my-incentives`. **Expect:** your own incentives only.

### TC-BM-11 Access denied

1. Type the URL `http://localhost:5173/platform-admin`. **Expect:** a no-permission page or no business data.

---

## Role 2: Team manager — `teammgr@qloax.com`

### TC-TM-01 Menu

1. Sign out, sign in with `teammgr@qloax.com`. **Expect:** the hub shows only **Lead Allocation** and **Queue Tasks**.
2. Open the menu. **Expect:** Home, Tasks, Activity, Field visits, Notifications, My incentives, My support tickets, Leads, Call queue, Customers, Messaging, Grievances, Applications, Workforce. No Targets, Performance, Settings, Staff or Lenders.

### TC-TM-02 Access denied

1. Type the URL `/targets`. **Expect:** "You do not have permission to access this page".
2. Type the URL `/users`. **Expect:** the same.

### TC-TM-03 Team queues

1. `/tasks` → click **Mine**, **Queues**, **All Visible**. **Expect:** a count for each.
2. **KNOWN ISSUE:** Queues shows 0 while All Visible shows open tasks.
3. `/leads/calls` (Call queue). **Expect:** your team's call queue.

### TC-TM-04 Reassign a lead

1. First create a lead as in TC-BM-02, with Full Name `QA-DP Lead Bravo`, Mobile `9000011102`, Email `qa.dp.bravo@example.com`, Pincode `411001`, Product `BL`, Amount `1200000`, Priority `High`, Source `Walk-in`, same consent values, checkbox ticked. (Teammgr may also have **Create Lead**.)
2. Open `QA-DP Lead Bravo` → **Reassign**. In **Reassign to** pick `Qloax Telecaller`, Reason Code `Manual reassignment`, click **Reassign Lead**.
3. **Expect:** "Lead assigned", Assigned By shows Qloax Team Manager.
4. Reassign it back to `Qloax Relationship Manager`.
5. **KNOWN ISSUE:** the owner list has no role labels and includes Rule Approver, Finance, Compliance and Tenant Admin.

### TC-TM-05 Task reassignment

1. In `/tasks` → **All Visible** look for a reassign control on a task row. **Expect per scope:** one exists. **Observed:** only **Complete**. Record as a gap.

### TC-TM-06 Application hold

1. `/applications`. Set the **Hold** filter to `Not on hold`. **Expect:** the list filters.
2. Open any application in Draft. **Expect per scope:** a hold control. **Observed:** none.
3. Open the Disbursed application. Click **Edit**, change Tenure to `48`, save. **Expect:** blocked. **Observed:** Edit is enabled, record whether it saves.

### TC-TM-07 Workforce

1. `/workforce`. **Expect per scope:** a **Team** tab with capacity. **Observed:** only "My attendance".
2. Type Attendance Notes `QA-DP check-in`. Click **Check In**. **Expect:** a row appears with today's date.
3. Click **Check Out**. **Expect:** the row shows an out time.

---

## Role 3a: Lender policy manager, maker — `ruleauthor@qloax.com`

### TC-POL-01 Menu

1. Sign in with `ruleauthor@qloax.com`. **Expect:** menu is Home, Notifications, My incentives, My support tickets, Lenders, Rule sets, Decisions.
2. **KNOWN ISSUE:** the home page is titled "Rule Engine Approver Portal".

### TC-POL-02 Create a rule set

1. `/rules` → **New Rule Set**.
2. Select: Decision Key `DK-sla.target`. (Do not use `DK-lead.assignment` or `DK-lead.duplicate`, they affect live routing.)
3. Type: Rule Set Name `QA-DP rule set one - do not publish`
4. Select: Scope Type `TENANT_DEFAULT`. Click **Create Rule Set**.
5. **Expect:** the detail page opens with a v1 DRAFT. **KNOWN ISSUE:** status shows ACTIVE with "No active version".
6. Create the same decision key and scope again with name `QA-DP rule set two - do not publish`. **Expect:** a duplicate refusal, or a second set. Record which.

### TC-POL-03 Edit, validate, simulate

1. Open v1 → **Edit Draft**. Type: Reason for this revision `QA-DP maker-checker test, synthetic`. Click **Save Draft**. **Expect:** "Draft definition updated successfully".
2. Replace the reason with `ABCDE1234F`, **Save Draft**. **Expect:** rejected. Restore the earlier text.
3. **Submit for Review** is disabled. Click **Validate**. **Expect:** "Validation Status: PASS", and Submit for Review turns on.
4. Click **Simulate / Test**. Facts: `{ "lead": { "branch_id": "br_mumbai" } }` → **Run Simulation**. **Expect:** COMPLETED, "No rules matched", output null.
5. Replace the facts with `{ not json`, **Run Simulation**. **Expect:** an error, not a crash.

### TC-POL-04 Submit for review and the self-approval block (SOD-01)

1. Click **Submit for Review**. Type: Submission Notes `QA-DP submitted for independent review`. Click **Submit Version**.
2. **Expect:** status IN_REVIEW, message "Version successfully submitted for review".
3. **Expect (SOD-01):** **Review / Approve (SOD-01)** is disabled, with "You wrote or edited this version, so another person must review and approve it".
4. **Expect:** the body is read-only ("Locked Rule Definition").

### TC-POL-05 Lender policy draft

1. `/lenders` → click **View** on `P104 Test Lender A` → **New policy draft**.
2. Select: Product `P104 PL A (PL)`. Select the product version shown (v1).
3. Type: Lowest rate `13`. Type: Highest rate `15`. Type: Effective from `2026-12-31`. Click **Save draft**.
4. **Expect:** "Policy draft saved", and a new DRAFT row.
5. **Expect (maker-checker):** **Activate** is disabled on your own draft, enabled on one written by someone else.
6. Make another draft with Lowest rate `16` and Highest rate `12`. **Expect:** refused.
7. **KNOWN ISSUE:** the lender list shows both **Pause** and **Activate** on every row.

### TC-POL-06 Decisions

1. `/decisions`. **Expect:** Total Evaluated, Successful Matches, Errors / No-matches, and a table with **View** per run.
2. **KNOWN ISSUE:** every run reads NO VERSION while "Errors / No-matches" reads 0.

---

## Role 3b: Lender policy manager, checker — `ruleapprover@qloax.com`

### TC-POL-07 Review queue

1. Sign out, sign in with `ruleapprover@qloax.com`. **Expect:** the **Governed Rules Queue** shows `QA-DP rule set one - do not publish`.
2. Open its v1. **Expect:** IN_REVIEW, "Created By / Submitted By: Qloax Rule Author", and **Review / Approve (SOD-01)** enabled.

### TC-POL-08 Approval dialog

1. Click **Review / Approve (SOD-01)**. **Expect:** Review Action `APPROVE`, Approval Seat `RULE_APPROVER`.
2. Leave Reviewer Comments empty, click **Confirm APPROVE**. **Expect:** blocked.
3. Type: Reviewer Comments `QA-DP checker comment, synthetic`. Click **Confirm APPROVE**.

### TC-POL-09 Step-up MFA (environment limit)

1. **Observed:** refused with "Approving, publishing or suspending a rule is unavailable: the project has no second factor, so step-up MFA cannot be checked". The version stays IN_REVIEW.
2. To test fully, use a project with TOTP on: enrol an authenticator at **Account → Security**, repeat TC-POL-08, enter the 6-digit code. **Expect:** approval succeeds.
3. **Do not publish** this rule set. Even an empty `DK-sla.target` set can change live SLA behaviour.

### TC-POL-10 Separation of duties, both ways

1. As `ruleapprover`, open a rule set draft made by someone else and approve it (TOTP environment only). **Expect:** allowed.
2. As `ruleapprover`, create a rule set named `QA-DP checker-authored - do not publish` (key `DK-sla.target`), validate, submit. **Expect:** **Review / Approve (SOD-01)** is disabled for you on it.

### TC-POL-11 Policy activation

1. `/lenders` → P104 Test Lender A → find the maker's draft (rates 13–15, effective 2026-12-31). **Expect:** **Activate** is enabled for you.
2. Do not click it unless you accept 13–15 percent going live on the test lender. If you do, use **Retire** afterwards.

---

## Role 4: Platform support — `support@qloax.com`

### TC-PS-01 Landing

1. Sign in with `support@qloax.com`. **Expect:** tenants, system health, feature flags, job queues.
2. Open the menu. **Expect:** Home, Governance & Administration (Security, Platform Console, Settings) only.
3. Type the URL `/leads`. **Expect:** no permission or no business data.
4. **KNOWN ISSUE:** the page is titled "Platform Super Admin Command Center" and says the operator holds authority over licences and flags.

### TC-PS-02 Console tabs (read-only)

Open `/platform-admin`, click each tab, and watch Network.

| Tab | Expect | Observed |
| --- | --- | --- |
| Tenants (Console) | Tenant list | 200 |
| Feature Flags | Read-only list | **403** `/platform/v1/flags` |
| Master Data | Read-only catalogues | **403** `/platform/v1/master-data` |
| Background Jobs | Queues and DLQ visible | **403** `/platform/v1/jobs`, UI "queues could not be read" |
| System Health | Health and latency | 200, shows DEGRADED at about 750 ms |
| Support Access (Break-Glass) | Requests list | 200 |
| Release Management | Release register | **403** `/platform/v1/releases` |
| Users | Read-only user list | **403** `/platform/v1/users` |

Record each 403 as a permission gap or a wording gap. Jobs and DLQ monitoring is in this role's scope.

### TC-PS-03 Tenant detail

1. Tenants tab → **Manage** on `Qloax`. **Expect:** read-only overview with tabs Overview, Feature Flags, Support view, and no suspend, edit or delete buttons.
2. **Expect:** the "Zero Business Data Projection" banner, and no leads, loans or customer data.

### TC-PS-04 Break-glass request (SOD-06)

1. Support Access tab → **Request Break-Glass Access**.
2. Select: Target Tenant `Qloax`. Type: Incident Reference `INC-2026-QA0101`.
3. Type: Duration `5`. Type: Justification `QA-DP SOD-06 request flow test, synthetic, safe to deny`. **Expect:** **Submit Request** stays disabled (over the 4-hour cap).
4. Change Duration to `0`. **Expect:** disabled.
5. Change Duration to `1`. Replace the justification with `ABCDE1234F`. **Expect:** refused.
6. Restore the justification from step 3. Click **Submit Request**. **Expect:** "Support access requested", a row with status **PENDING** and Approver "Pending".
7. **Expect (SOD-06):** no approve, deny or revoke control for support.
8. Cross-role: sign in as `tenantadmin@qloax.com`, open the approvals screen, find `INC-2026-QA0101` and deny it. Sign in as support again. **Expect:** status DENIED.
9. **KNOWN ISSUE:** the requester shows as a raw ID like `usr_01M8…`, not a name.

### TC-PS-05 Mutating actions return 403

1. Master Data tab → **Import Master Data**.
2. Catalogue stays `PINCODES`. Type: Code `999999`. Type: Label `QA-DP synthetic item`.
3. Click **Preview Dry-Run**. **Expect:** red message "You don't have access to this", and **403** on `POST /platform/v1/master-data/imports`.
4. Click **Commit Import**. **Expect:** the same 403.
5. Try any other write that appears (a flag toggle, a queue pause, a dead-letter replay). **Expect:** 403.

### TC-PS-06 Confirm nothing was written

1. As `tenantadmin@qloax.com` or `owner@qloax.com` check that no pincode `999999` exists and that the Qloax tenant status, flags and entitlements are unchanged.

---

## Clean-up

| Item | How |
| --- | --- |
| Leads `QA-DP Lead Alpha`, `QA-DP Lead Alpha Copy`, `QA-DP Lead Bravo` | Archive from the lead page (Branch manager has **Archive**). |
| Targets (2026-12 and 2026-Q4) | Reject as owner or tenant admin. |
| Rule sets `QA-DP …` | Leave IN_REVIEW or draft. Never publish. |
| Policy draft (13–15, 2026-12-31) | Ask an admin to retire it, or leave it as a draft. |
| Break-glass `INC-2026-QA0101` | Deny it as tenant admin (TC-PS-04 step 8). |
| Reassigned leads | Confirm each is back with its original owner. |

## Sign-off

| TC | Pass / Fail / Blocked | Notes |
| --- | --- | --- |
| TC-BM-01 | | |
| TC-BM-02 | | |

Continue the table for every TC above.
