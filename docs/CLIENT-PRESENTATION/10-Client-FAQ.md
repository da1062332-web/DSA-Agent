# 10 — Client Questions and Answers

Simple, confident answers. Where something is not built or not switched on, the answer says so — honesty here wins trust.

---

## Leads and customers

**1. How does a DSA create a lead?**
Staff click **Leads → Create Lead**, enter the customer's name, mobile, pincode, product and amount, and record the customer's consent. Leads also arrive automatically from your sub-agents' portal, your public apply link or QR code, ad platforms (Facebook, Google Ads, JustDial) and bulk import from Excel.

**2. What happens right after a lead is created?**
The platform checks for duplicates, gives the lead a score from 0 to 100, assigns it to the right person or queue, and creates a "First contact" task. All within seconds.

**3. How are leads assigned?**
Automatically by your routing rule — for example by branch, or to the telecaller team that speaks the customer's language. Managers can reassign any lead with a reason, and the change is recorded.

**4. What if the same customer comes in twice?**
The platform flags it as a duplicate (by mobile, email, or name with birth year and pincode) and puts the pair in a review queue. A manager merges them or dismisses the flag. Nothing is lost.

**5. Can one DSA see another DSA's customers?**
No. Each client organisation's data is separated at the database level. Inside your organisation, staff see only their own, their team's or their branch's records, depending on their role. Your sub-agents see only their own referrals, with masked customer names.

**6. Can a telecaller see the customer's full phone number?**
Only at the moment of calling, only if the customer has given contact consent, and every reveal is recorded. Lists always show masked numbers.

**7. How do we track follow-ups?**
Every call outcome is logged; "Call back later" creates a reminder task at the chosen time; handovers create a task for the RM; missed field visits create a follow-up task. Each person sees overdue tasks on their dashboard.

## Applications and documents

**8. How does an RM manage customer applications?**
The RM qualifies the lead and converts it in one click into a customer and a loan file. The file shows seven stages — Draft, Documents, Credit review, Ready, With lender, Sanctioned, Disbursed — and the RM works the documents and consents while Loan Operations handles review and lender submission.

**9. How do we track pending documents?**
Each file has a checklist generated from the product. It shows each item's status (pending, received, accepted, rejected with reason, waived) and a counter like "2 of 6 required documents still to be accepted".

**10. Can customers upload their own documents?**
Yes, through a secure, time-limited link protected by a one-time code. The feature is built; it is switched off in the current demo environment and will be enabled for your account during setup.

**11. Can customers' documents be shared?**
Only under control. Documents go to a lender only in a frozen package, and only if the customer has given "share with lender" consent for **that** lender. Every share is recorded with the recipient, purpose and fields. Time-limited share packages exist for co-lenders, partners and auditors, and can be revoked.

**12. How do you protect Aadhaar and PAN?**
Aadhaar images are masked before they are stored; PAN and account numbers are encrypted; staff cannot type these numbers into notes or comments; files are scanned for malware; download links expire.

**13. Can one person upload and approve a document?**
No. The person who uploads a file cannot accept it. A second person must.

## Lenders and approvals

**14. How are applications monitored?**
Through the journey stepper and status history on each file, the dashboards, the Work-in-progress tracker report, and a customer status link that the customer can open without logging in.

**15. How does the approval workflow work?**
In stages: documents are accepted by a reviewer; the credit review (lender match, eligibility, checks) marks the file ready; the fee disclosure is recorded; the package is built only if documents and consent are complete; the lender's decision (query, sanction, rejection) is recorded on the lender case and updates the file automatically; disbursements are recorded by one person and verified by another.

**16. Can we send one file to several lenders?**
Yes. Each lender submission is a separate "lender case" with its own status, queries and decision. One sanction is enough for the file to show "Sanctioned".

**17. How do you choose the right lender?**
Lender match shows which lenders will accept the file, for how much, at what EMI and FOIR, and why a lender is not eligible (for example, "pincode not serviced"). It uses each lender's policy, which your Lender Policy Manager maintains.

**18. Do you integrate with lender systems?**
Submissions can be by portal, email, physical docket or lender API. Lender API connections and reading lender status emails are supported where configured for that lender.

**19. Do you pull credit bureau reports?**
Yes, with the customer's bureau consent and a configured bureau connection. Only the summary (score, accounts, EMI, overdue days, enquiries) is stored — never the PAN or date of birth. One current limit: RMs cannot yet open credit reports of their own customers; Loan Operations can (fix pending).

## Money

**20. How are commissions calculated?**
You set a commission plan per lender: what triggers it (disbursement, sanction or first EMI), the basis (disbursed, sanctioned or net amount) and the rate slabs. Once a second person approves the plan, every verified disbursement is priced automatically, and the referring partner's share is created as a payable. If a loan is cancelled soon after disbursal, the platform proposes a clawback for approval.

**21. How do we track payouts?**
Finance creates payout requests from each partner's eligible amounts; TDS and GST are worked out per line; the Owner approves (never the person who created it); the platform generates the bank file and records the bank reference (UTR) after payment. Partners see their statements and payout status in their portal.

**22. Does the platform pay partners automatically?**
Not today. It prepares the approved bank file; the payment is made through your bank, and the UTR is recorded in the platform.

**23. Can we see how much commission lenders still owe us?**
Yes. The "Commission earned vs received" card shows earned, received and the shortfall per lender, with a six-month trend. Reconciliation matches lender statements line by line.

**24. Do you handle staff incentives?**
Yes. Incentive plans per role pay by slab of achievement against each person's approved monthly target. Finance prepares the month, a second person approves, and a payroll file is produced. Each staff member sees their own incentives.

## Management and control

**25. Can management monitor individual performance?**
Yes. The Owner and Branch Managers drill down from the organisation to each branch and each RM; the Performance dashboard shows achievement against targets; the Leaderboard ranks staff.

**26. Can we control what each employee sees?**
Yes. Every role sees only its screens, and the server checks every action again. Assignments are limited to a branch or to the whole organisation. You can create custom roles from the permission catalogue.

**27. How can we identify pending applications?**
The Work-in-progress tracker lists every open file with its stage and how long it has been there; the "Sanctioned but undisbursed" report lists sanctions at risk of expiring; dashboards show files in review and on hold.

**28. How do we track complaints?**
Each complaint is recorded against a lead or application with category and channel, gets an acknowledgement reference, an owner and a due date, can be referred to the lender, and is resolved with a written resolution (or reopened). Low customer-feedback scores can be raised as complaints.

**29. Can Compliance export evidence?**
Compliance can search the full audit trail, see field-by-field changes and seal the log into a tamper-evident chain. Evidence-pack export is built; the download currently returns a receipt rather than the full pack, and a fix is awaiting approval.

**30. Is there an audit trail?**
Yes. Every important action — lead changes, document reviews, consents, lender submissions, sanctions, approvals — is logged with who, when and what changed.

**31. Are you DPDP-ready?**
The platform records consent by purpose, blocks data sharing without the right consent, keeps a data-sharing inventory, runs customer data requests with 30-day deadlines, applies retention periods, and has a data-breach register with the 72-hour reporting timeline. How you use these is your policy; the tools are in place.

**32. Do you meet the RBI requirements for DSAs?**
The platform supports the key ones in its workflow: fee and interest disclosure to the customer before submission, Key Fact Statement receipt, and records of partner undertakings, certification and training. Your compliance team should confirm the full regulatory checklist.

**33. Is two-factor login available?**
Yes, it is built, including a fresh code for sensitive approvals. It is switched off in the current production setting and will be switched on during your setup.

**34. Do you have an Auditor role?**
The role exists in the platform's standard set with audit and evidence rights, but it is not set up in the demo organisation and has no dedicated dashboard yet. Today the Compliance Officer covers this, and we can create an Auditor login for you.

**35. Can we import our existing data?**
Yes. The import wizard takes CSV files for leads, customers, applications and daily lender status sheets, lets you map columns, preview, commit — and undo an import if needed.

**36. Can we change business rules without waiting for a software release?**
Yes. Routing, checklist, eligibility and lender policies are rule sets. A Lender Policy Manager drafts and tests a change; a different person approves; it goes live immediately, and every decision is logged.

**37. Do you send SMS and WhatsApp?**
Yes, from approved templates, with consent, opt-out, quiet hours and hourly limits checked before every message, once your SMS/WhatsApp/email providers are connected.

**38. Do you have a mobile app?**
There is no app-store app, but the web application can be **installed on a phone's home screen** ("Install app"). Field staff get a **Field mode** that works without signal: new leads and logged activities are saved on the phone and sent automatically when the connection returns, without creating duplicates. Documents can be photographed with the phone camera, and browser push notifications can be switched on.

**39. Is there a dialler?**
Click-to-call works through a connected telephony provider (such as Exotel), ringing the agent's phone and bridging the customer, with optional call recording under consent. Without a provider, staff dial on their own phone and log the outcome.

**40. What happens if two people edit the same record?**
The second save is refused as out of date and asked to reload, so nobody silently overwrites someone else's work.

---

## Where to verify (presenter only)

Answers draw on documents 01–08. Key sources: `apps/api/src/modules/crm/leads/*`, `origination/*`, `finance/*`, `compliance/*`, `audit/*`; open issues in `docs/QA/DSA-Manual-Testing/12-Final-QA-Sign-Off.md`; MFA in `docs/DSA_FINAL_RELEASE_READINESS.md` §7; payment gateway in `finance/payment-gateway.ts`; telephony in `crm/activities/telephony/routes.ts`.
