# Devyani: study and demo guide

Prepared 13 Dec 2026 for a manager demo, then a client demo. **Internal: do not send this file to the client** (section 7 lists known problems).

How to use it tonight:

1. Read sections 1 to 3 (what the project is and how one loan travels through it). About 30 minutes.
2. Do the practice run in section 4 with the app open. About 45 minutes.
3. Read section 5 (your own work) twice, then say it aloud.
4. Just before the demo, re-read sections 6 to 8.

---

## 1. The project in simple words

**What is a DSA?** A Direct Selling Agent is a company that finds people who need loans and takes their file to banks. The bank gives the loan. The bank then pays the DSA a commission. The DSA never lends its own money.

**What did we build?** A CRM that a DSA company uses to run that whole business: from "a customer called us" to "the bank paid us our commission, and we paid our partner."

**Without it**, a DSA uses Excel, WhatsApp and phone calls. Files get lost, nobody knows a loan's status, and the bank can underpay without anyone noticing.

**One line to remember:**

> Lead → Customer → Loan file → Documents → Bank → Approval → Money released → Commission → Partner paid.

### Words people mix up

| Word | Simple meaning |
| --- | --- |
| **Lead** | Someone interested in a loan. Not a customer yet |
| **Application** | The actual loan file, created when a good lead is "converted" |
| **Banking partner / lender** | The bank or NBFC that gives the money |
| **Banking partner case** | One application sent to one bank. Three banks means three cases |
| **Sanction (approval)** | The bank says "yes, we will lend". Money has **not** moved yet |
| **Disbursement / payout / tranche** | The bank actually releases money, maybe in parts. Each part is a tranche |
| **Connector** | A sub-agent who sends customers to the DSA and earns a share of the commission |
| **Maker-checker (SOD)** | One person does it, a **different** person approves it |
| **Tenant** | One client company's separate space in the system |

### The menus were renamed on 12 Dec

Older documents, the code and your task page use the old names. The screen shows the new ones.

| Old name | What the screen says now |
| --- | --- |
| Lenders | **Banking partners** |
| Lender cases | **Banking partner cases** |
| Sanction and disbursement | **Loan approvals and payouts** |
| Reconciliation | **Payment matching** |
| Record Sanction / Record Tranche | **Save Approval** / **Record Payout** |
| Post-sanction tab | **After approval** |
| Clawback | **Take-back** |

Do not confuse **Loan approvals and payouts** (bank → customer) with **Payouts** (DSA → connector).

---

## 2. Who does what

Think of it as a relay race. Each role carries the file for one lap.

| Role | Lap in the race | Login |
| --- | --- | --- |
| **Telecaller** | Creates the lead, calls the customer, hands interested ones to the RM | telecaller@qloax.com |
| **Relationship Manager (RM)** | Qualifies, converts to a loan file, takes consents, collects documents | rm@qloax.com |
| **Loan Operations** | Checks documents, picks the bank, submits, records the bank's answer | loanops@qloax.com |
| **Branch Manager** | Reassigns leads, **verifies** money that Loan Ops recorded | branchmgr@qloax.com |
| **Finance Executive** | Sets commission rates, makes invoices, matches bank payments, requests payouts | finance@qloax.com |
| **Owner** | Sees the whole business, **approves** commission plans and payouts | owner@qloax.com |
| **Compliance** | Read-only watch: audit trail, consent, data sharing | compliance@qloax.com |
| **Lender Policy Manager** | Writes the rules (routing, eligibility, bank policies) | policymgr@qloax.com |
| **Connector** | Outside partner with a small separate portal | separate login |

**Why so many roles?** This is the question you found confusing, and a manager may ask it. Two reasons:

1. **Safety.** The person who records money must not be the person who approves it. Otherwise one person could commit fraud alone.
2. **Privacy.** A telecaller does not need to see bank details, so the system does not show them.

Old documents also list *Document Verifier* and *Commission Approver*. Those roles were retired. Loan Operations now checks documents, and the Owner approves commission and payouts.

---

## 3. One real-life story, start to finish

**Ananya** earns ₹75,000 a month and wants a ₹3,00,000 personal loan. Follow her file.

| # | Who | What happens | Status afterwards |
| --- | --- | --- | --- |
| 1 | Telecaller | Ananya calls. Creates a lead and records her **consent** (required by the DPDP privacy law). The system checks for duplicates, gives a score, assigns an owner and creates a "First contact" task | Lead: **New** |
| 2 | Telecaller | Calls her and logs the result. She is interested, so clicks **Hand over to RM** | Lead: **In progress** |
| 3 | RM | **Qualify Lead**: salaried, ₹75,000 income, wants ₹3,00,000 | Lead: **Qualified** |
| 4 | RM | **Convert to Loan Application**. One click creates the customer *and* the loan file | Lead: **Converted**, Application: **Draft** |
| 5 | RM | Fills Ananya's customer profile (employment, employer, years in work, income, monthly EMIs). Records consents, including "share with *this* bank". Chooses the product, and the system produces the **document checklist** | Application: **Documents pending** |
| 6 | RM | Uploads PAN, bank statement and salary slips. Files are virus-scanned and Aadhaar images are masked | Each item: **Submitted** |
| 7 | Loan Ops | Accepts or rejects each document. **The uploader cannot accept their own file** | Application: **Under review** |
| 8 | Loan Ops | Runs the **banking partner match**: which banks will accept her, how much, what EMI | **Ready for submission** |
| 9 | Loan Ops | Records that fees and interest were shown to Ananya (an RBI requirement). **Build Package** → **Submit** to the bank | **With banking partner** |
| 10 | Loan Ops | The bank asks a question (**Query**), we answer. The bank says yes for ₹2,80,000 | **Sanctioned** |
| 11 | Loan Ops, then Branch Manager | Loan Ops **records** the payout. The Branch Manager **verifies** it | **Disbursed** |
| 12 | System | Verification automatically triggers the **commission** calculation | Commission: **Earned** |
| 13 | Finance | Makes the monthly invoice to the bank, then matches what the bank really paid | Invoice: **Issued** |
| 14 | Finance, then Owner | Finance requests the connector's payout. The Owner approves, downloads the bank file and records the payment | Payout: **Approved → Paid** |

**Steps 9 to 14 are where your work lives.**

### Follow the money (example numbers)

The bank releases ₹2,80,000, and this bank's agreed rate is 1%.

| Line | Working | Amount |
| --- | --- | --- |
| Commission the DSA earned | 1% of ₹2,80,000 | **₹2,800** |
| GST, if the DSA is a company | 18% of ₹2,800 | + ₹504 |
| TDS the bank will hold back | 2% of ₹2,800 | ₹56 |
| Money we expect in the bank account | 2,800 + 504 − 56 | **₹3,248** |

GST and TDS rates are settings, not fixed in code. If the DSA is an individual or proprietor, the invoice shows no GST because the bank pays it (reverse charge). TDS is shown on the invoice for information; it does not reduce the invoice value.

### The four safety gates (a good thing to show)

The system **refuses** to continue when:

- consent for that purpose, or for that particular bank, is missing;
- a mandatory document is not accepted;
- the fee and interest disclosure is not recorded;
- the same person tries to approve their own work.

---

## 4. Practice run: create one application yourself

> **Read first.** The app on this laptop uses the **shared hosted database**, so anything you create is visible to the team. Use invented data only, but make it **look real**, because your manager and client will see it. Never use a real person's PAN, Aadhaar, phone or email.

| Detail | Use this |
| --- | --- |
| Customer | Ananya Kulkarni |
| Mobile | 9800000111 |
| Email | ananya.kulkarni@example.com (example.com can never belong to a real person) |
| Area | Mumbai, 400008 |
| Job | Salaried, Sahyadri Software Services Pvt Ltd, 4 years |
| PAN and date of birth | AKLDN4821Q (made up: its 4th letter is never used in a real PAN), 14 March 1994 |
| Income and EMIs | ₹75,000 a month, existing EMIs ₹0 |
| Loan | Personal loan, ₹3,00,000, 36 months, purpose Home improvement |
| Sample documents | `uploads/demo-ananya-kulkarni/` in the project folder on this laptop (6 files, marked SAMPLE) |
| Bank reference | SB/PL/2026/04817 |
| Fee receipt | RCPT-2026-1182 |
| Approval | ₹2,80,000, 11.5%, 36 months |

You need four logins for the main journey: Telecaller, RM, Loan Ops and Branch Manager. Tip: use one browser profile for each, so you are not signing in and out during the demo.

**A. Telecaller**

1. **Leads → Create Lead**. Fill name, mobile, pincode 400008, Personal Loan, ₹3,00,000. Tick consent. Save.
2. Open the lead: **More → Mark contact attempted**, then **Mark in progress**.
3. Click **Hand over to RM**. The system gives the lead to the RM with the **fewest open leads**, not always to rm@qloax.com. On 13 Dec it went to Vaibhav Katkar (3 open leads against 7), so rm@ could not see it.
   - *Fix, and a nice demo step:* sign in as **Branch Manager**, open the lead, **Reassign** → Qloax Relationship Manager → reason **Workload rebalance**.

**B. Relationship Manager**

4. Open the lead → **Qualify Lead** → Salaried, 75000, 300000 → submit.
5. **Convert to Loan Application**.
6. Open the customer and fill the whole profile, including **Months in job or business** (48 for 4 years) and **Monthly EMIs** (enter 0 if none). This check is new from 12 Dec; without it the Draft stage stays incomplete.
7. Customer → consents → add **Loan processing**, **Share with lender** (pick the exact bank you will use) and **Verification check**.
8. Application → fill tenure and purpose, choose the product, start documents.
9. Upload a sample PDF for each item. Aadhaar must be a JPEG or PNG image, not a PDF. *Let the RM do every upload*, so that Loan Ops is free to accept them.

**C. Loan Operations**

10. **Documents** → review → accept each one. The file moves to credit review by itself after the last one.
11. Application → **Run banking partner match** → **Verify & next**.
12. Record the fees and interest shown to the customer.
13. **+ New Banking Partner Attempt** → **Build Package** → **Submit**, with a made-up reference.
14. Optional: **Query** → **Respond to Query**.
15. *Your feature:* on the case, use **Add fee** (login fee, ₹2,500), then **Mark paid** with a receipt reference.
16. **Update Status** → under processing → **SANCTIONED**. Do **not** choose PAID OUT here (see section 7).
17. **Loan approvals and payouts** → save the approval: ₹2,80,000, 36 months, 11.5%.
18. *Your feature:* **After approval** tab → add a condition and a document with a due date.
19. **Record Payout** ₹1,40,000. Notice that you cannot verify it yourself.

**D. Branch Manager**

20. Same screen → verify → **VERIFY (Approve payment)** → **Submit Decision**.

**E. Finance** (*your features*)

21. **Commission → 4. Rate Slabs** → try the preview calculator.
22. **Invoices**, **Payouts**, **Payment matching**: open each one and say what it is for. The bank sheet import and the bank file need the **Owner** login.

---

## 5. Your work, explained so you can defend it

**Your lane: the money half of the business.** Others bring the loan to the bank. Your part covers the bank's reply, what it owes us, what it really paid, and paying partners.

> "My area is the revenue loop. Once a loan reaches the bank, my modules bring the bank's status back, track what is pending after approval, calculate our commission, invoice the bank, check what it paid, and prepare partner payments."

From git (your email, 27 Nov to 9 Dec): seven assigned tasks, plus a round of encryption fixes. The migrations manifest marks your database changes as applied to hosted.

### The seven tasks

**1. P0-06: Removed the ledger, added an accounting export**
- *Problem:* the app had a full accounting book nobody used, because DSAs keep accounts in Tally or Zoho.
- *Built:* removed it and added one button that downloads a month's invoices and payouts as a CSV for the accountant.
- *Show:* Invoices → **Accounting export**.
- *Good detail:* the old database tables were kept on purpose. Deleting code can be undone; deleting data cannot.

**2. P1-07: Bank status sheet import (MIS)**
- *Problem:* most banks have no API. They email a daily sheet with thousands of rows, and staff updated cases by hand.
- *Built:* upload the sheet, match each row by the bank's reference number, and update the cases automatically.
- *Show:* as **Owner**, Import and export → "Banking partner case status (daily bank sheet)".
- *Good detail:* one bad row does not stop the file. It goes to an exceptions list.

**3. P2-01: Commission engine** (your biggest task)
- *Problem:* commission was a fixed 1.5% in the code for every bank. Real rates depend on monthly volume.
- *Built:* rate slabs per bank and product. When a payout is verified, commission is calculated by itself. Plus a monthly invoice to the bank.
- *Show:* Commission → **4. Rate Slabs** → preview.
- *Good detail:* each calculation remembers which slab was used. If no slab fits, it stops with an error; it never guesses a rate.

**4. P2-02: Payment matching and take-backs**
- *Problem:* banks underpay or skip payments, and nobody noticed.
- *Built:* import the bank's statement, match it line by line, and raise an exception for money **never paid**. If a loan is cancelled within 90 days (the default), it proposes a commission take-back.
- *Show:* Payment matching → Exceptions Workbench.
- *Good detail:* the system only *proposes* a take-back. A person must approve it.

**5. P3-04: Field check-in and partner payment file**
- *Built (a):* staff check in with GPS location, stored only if they agree.
- *Built (b):* a bank file (NEFT) to pay partners.
- *Show:* Workforce → My attendance; Payouts → **Download bank file** (Owner login).
- *Good detail, your best story:* the old file wrote a fake IFSC and "NOT_CONFIGURED" when details were missing, and a bank might have accepted it. Now the whole file is refused and the partner is named.

**6. P4-09: Bank fee tracking**
- *Problem:* banks charge customers a login fee. RBI rules mean a DSA must not collect that money, but staff still need to know whether it was paid.
- *Built:* a card that records the fee and the bank's receipt. There is no "pay" button anywhere.
- *Show:* Banking partner case → **Banking partner fees** card.

**7. P4-10: After-approval tracking**
- *Problem:* approval is not money. Deals get stuck on auto-debit setup, e-signing or missing papers.
- *Built:* a list of pending items with due dates, and an automatic task when one is overdue.
- *Show:* Loan approvals and payouts → **After approval**.

### Which screens are yours, and which are not

Checked in git on 13 Dec (the author of the lines that are in the code today).

| Screen | Yours | Built by teammates |
| --- | --- | --- |
| Banking partner case | The **Banking partner fees** card | The rest: attempts, package, submit, query, status |
| Loan approvals and payouts | The whole **After approval** tab | Saving the approval, recording and verifying payouts |
| Commission | The whole **4. Rate Slabs** tab; automatic calculation behind the scenes | Plans, calculations and recalculation tabs (you changed parts of them) |
| Invoices | **Generate banking partner invoice**, **Accounting export** | The invoice register |
| Import and export | The bank status sheet import and its column mapping | The import wizard and the other imports |
| Banking partner page | The **statement format** card | The rest of the page |
| Payment matching | Behind the scenes: reading the statement by format, the matching fix, the "never paid" check | The screen itself |
| Payouts | Behind the scenes: the bank file that refuses missing details | The screen and the approval flow |
| Workforce | Location sharing, and the **My attendance / Team** split | Basic check-in and check-out |
| Leads, Customers, Applications, Documents | Only the PAN and date-of-birth encryption inside Customers | Everything else |

Safe sentence when the screen is not yours: "That part was built by my teammate. My work starts after the file reaches the bank."

### Extra: encryption fixes (8 and 9 Dec)

> "I strengthened how we encrypt sensitive data. Each purpose now gets its own key, so one key does not open everything. An encrypted payment reference is tied to its own payout and cannot be copied to another. And PAN or Aadhaar typed inside a sentence is now hidden in the audit log, not only when it is the whole field."

If asked for more: you also wrote down the decisions that still need an owner, in `docs/ENCRYPTION_OPEN_DECISIONS.md`.

### If you forget everything else, remember these three

1. **Commission was a fixed 1.5%. Now it follows each bank's real rate slabs.**
2. **The payment file used to invent bank details. Now it refuses.**
3. **We can now see money the bank never paid.**

---

## 6. Demo scripts

### Records you made on 14 Dec, ready to show

| What | Where |
| --- | --- |
| Customer Ananya Kulkarni, loan file APP-54XSM8EZ | Applications |
| Bank case, ref SB/PL/2026/04817, login fee paid | Banking partner cases |
| Approval of ₹3,00,000, pending items, payout of ₹1,50,000 verified | Loan approvals and payouts |
| Draft plan for P104 Test Lender B with three rate bands | Commission → 4. Rate Slabs (Finance login) |

In the demo, **open these finished records** instead of creating everything again. Create only one new lead live, as it takes a minute.

### For your manager (about 12 minutes)

| Time | Do | Say |
| --- | --- | --- |
| 1 min | Owner → Home | "A DSA takes customers to banks and earns commission. This runs that whole business." |
| 4 min | Open your practice application and walk through its stages | Tell Ananya's story. "Each stage belongs to a different role." |
| 5 min | Fees card → After approval → Rate Slabs preview → Payment matching → Accounting export | For each: the problem, what I built, why it matters |
| 1 min | Try to verify a payout as the person who recorded it | "Nobody can approve their own money entry." |
| 1 min | Close | Say honestly what is open (section 7) |

### For the client (about 15 minutes)

Do not mention task numbers, code or bugs. Talk about benefits:

1. "Every enquiry is captured with consent and gets an owner."
2. "One click turns an interested customer into a loan file."
3. "The system tells you which documents are needed, and which banks are likely to say yes."
4. "Nothing incomplete reaches a bank."
5. "Two people must confirm any money entry."
6. "You know what each bank owes you, and what it has not paid."
7. "Every action is recorded."

Word-for-word scripts (5, 15 and 30 minutes) are in `docs/CLIENT-PRESENTATION/09-Client-Live-Demo-Script.md`, and 40 client questions are in `10-Client-FAQ.md`. Use the rename table in section 1 while reading them, because they were written before the menus changed.

---

## 7. Know this before you go in

### Get ready tonight

- [ ] Sign in works on this laptop (see the note at the end of this section).
- [ ] All the logins work, and you have the passwords.
- [ ] One application is already at the **Sanctioned** stage, so a slow step cannot stop you.
- [ ] **Live commission cannot run on this setup.** Approving a commission plan or a partner payout is refused while two-factor sign-in is off for the project (`SUPABASE_MFA_ENABLED=false`). This is a deliberate safety rule, so do not try to get around it. Show the **Rate Slabs preview** instead.
- [ ] About the **Rate Slabs preview**: It works on a draft plan and saves nothing. On 13 Dec the only plan (P104 Test Lender A) was a draft with **no slabs**, so Finance must add slabs to it first.

### Avoid clicking

These were found in the 11 Dec test run. I confirmed the first three in the code on 13 Dec and did not re-test the rest.

| Avoid | Why |
| --- | --- |
| Typing a fee as `2500` on the Banking partner fees card | It fails with "Request validation failed". Type `2500.00`. A small open bug in your own feature |
| Uploading an **.xlsx** file in Import | The screen accepts it but the system can only read **CSV**. This is an open gap in your own task |
| Checking the application status right after **recording** a payout | It already says partly disbursed before anyone verifies. Verify first |
| **Update Status → PAID OUT** on a case | It skips the verification step |
| Audit → **Verify Chain Integrity** | Shows a false "broken chain" |
| Evidence pack download | Gives a receipt, not the full pack |
| Customer upload link | Switched off for this tenant |
| Credit report as **RM** | Shows "not found". Use Loan Ops |

### Be honest about status

- The 11 Dec end-to-end run passed **37 of 44** steps: 3 failed and 4 were blocked. The journey from lead to verified payout worked.
- Commission → invoice → partner payout has automated tests but **has not been shown working in the browser** end to end.
- The QA document says **"Not ready for sign-off"**. Say "pilot-ready with test data", never "live in production".
- Your Notion task page still says **"Not started"** for all seven tasks. Your manager may look at it, so update it or mention it first.

### Port note

On 13 Dec the web app was sending requests to port 3000 while the API ran on port 3001. This is fixed on this laptop: `VITE_API_PROXY_TARGET` in `apps/web/.env` is now `http://localhost:3001`. If the API is later started with plain `npm run dev`, it uses port 3000, so change that line back to 3000.

---

## 8. Questions your manager may ask

**What did you work on?**
Lender cases, finance and workforce: seven tasks covering bank status import, commission, invoicing, payment matching, partner payment files, fee tracking and after-approval tracking. Then encryption fixes.

**Did you write it yourself?**
Say it straight: "I built it with an AI assistant, and I have since studied what each part does and why." Then explain one task well. That convinces more than claiming every line.

**How is commission calculated?**
When a payout is verified, the system adds up that bank's payouts for the month in that product, including this one. The total decides the slab. That slab's rate applies to this whole payout. Example: if 0 to ₹50 lakh pays 1% and above that pays 1.25%, a ₹4 lakh payout that takes the month to ₹52 lakh earns 1.25% on the full ₹4 lakh = ₹5,000.

**Do earlier payouts that month change when we reach a higher slab?**
Not automatically. There is a separate recalculation proposal that a second person approves.

**What if the same payout is processed twice?**
The system checks whether that payout already has a calculation and skips it, so commission is counted once.

**What if the bank pays less than expected?**
Payment matching raises an exception with the difference. If it paid nothing at all, that is also raised.

**Does the system send money to partners?**
No. It prepares an approved bank file. The payment is made through the bank, and the Owner records the reference number (UTR).

**Why can't the same person approve?**
To prevent fraud. Rate plans, payouts, loan payout verification and take-backs all need a second person.

**How do you keep one client's data separate from another's?**
Every record belongs to one tenant. The tenant comes from the login, not from the page, and the database enforces it as well.

**What technology is used?**
React for the website, Node.js with Express for the API, PostgreSQL on Supabase for the database and login.

**What is pending in your area?**
Reading Excel files directly, because only CSV works today; a full browser run of commission to payout once a plan is approved; and a few encryption decisions that need an owner.

**A question you cannot answer?**
"I'm not certain. Let me check and tell you today." Never guess in front of a client.

---

## Where this came from

Git history for your email; your Notion lane page; the code on branch `devyani` on 13 Dec 2026; `docs/DEVYANI_TASK_COMPLETION_AND_DEMO_SCRIPT.md`; `docs/CLIENT-PRESENTATION/`; `docs/QA/DSA-Manual-Testing/E2E-RUN-REPORT-2026-12-11.md`. Tests were not re-run for this guide, and no records were created.
