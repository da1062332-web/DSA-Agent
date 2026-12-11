# 08 — Forms, Validation and Error Testing

Validation rules come from the zod schemas in `packages/contracts`. Check each rule in the UI **and** at the API (the API must reject even if the UI is bypassed).

## Field rules

| Field type | Valid input | Invalid inputs to try | Expected |
| --- | --- | --- | --- |
| Mobile number | E.164, e.g. +919800000001 (`^\+[1-9]\d{6,14}$`) | 9800000001, +91 98, letters | Inline error; Save disabled or 422 |
| PIN code | 6 digits, not starting with 0 | 012345, 12345 | Inline error or 422 |
| Amount (money) | Digits with up to 2 decimals; sent as a string | -5, 1.234, abc | Inline error or 422 |
| Date | YYYY-MM-DD; future dates refused where the field is a past event | 2026-13-01, 31/12/2026 | Inline error or 422 |
| PAN (only where the workflow needs it) | ABCDE1234F format; stored masked | ABCDE12345 | 422; never echoed unmasked |
| GSTIN | 15-character GSTIN pattern | random 15 chars | 422 |
| IFSC | 4 letters, 0, 6 alphanumerics | ABCD1234567 | 422 |
| Free-text (remarks, notes, descriptions) | Plain text | Any PAN, Aadhaar (12 digits), 9–18-digit number, "DOB 01-01-1990" | 422 VALIDATION_ERROR (`freeTextNoS3`) |
| Bank account, UTR, loan account | Not stored in the MVP | Any value | Rejected |
| File upload | PDF or image; 10 MB per document (20 MB request cap) | .exe, 25 MB file, empty file | Clear error; nothing stored |
| Required fields | — | Empty | Required message on each; no request sent |
| Double submit | — | Click Save twice quickly | One record only |

## Forms found in the screens

For each form: submit empty, submit each invalid value from the table above, submit valid data, then Cancel with changes.

| ID | Module | Form (file) | Fields | Checks | Actual Result | Status |
| --- | --- | --- | --- | --- | --- | --- |
| FRM-001 | access-control | RoleDetailPage | Concurrency Version, Custom Role, Role Code, Role Display Name, System Template | Empty, invalid, valid, cancel |  | Not Run |
| FRM-002 | access-control | RolesListPage | Custom Role, Role Code, Role Name, System Template | Empty, invalid, valid, cancel |  | Not Run |
| FRM-003 | activities | LogActivityForm | Activity Kind, Duration (seconds), Interaction Notes, Occurrence Date & Time, Outcome, Select Application, Select Customer, Select Lead, Subject ID, Subject Type | Empty, invalid, valid, cancel |  | Not Run |
| FRM-004 | admin | BranchesPage | Code, Name, PIN code, Status, Time zone | Empty, invalid, valid, cancel |  | Not Run |
| FRM-005 | admin | LenderDetailPage | Agreement document reference, Channel, DSA code, Email, Global lender reference, Level, Name, Permitted categories, Permitted geographies, Phone, Reason (required), Regulator reference, Role, Status … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-006 | admin | LendersPage | Global lender reference, Name, Regulator reference, Search name, Status, Type | Empty, invalid, valid, cancel |  | Not Run |
| FRM-007 | admin | OrganisationPage | Constitution, Legal name | Empty, invalid, valid, cancel |  | Not Run |
| FRM-008 | admin | ProductDetailPage | Applicant types, Category, Effective from, Fees (text), Illustrative rate, In force, Maximum amount (INR), Maximum tenure (months), Minimum amount (INR), Minimum tenure (months), Next review date, Product name, Reason, Secured loan | Empty, invalid, valid, cancel |  | Not Run |
| FRM-009 | admin | ProductsPage | Applicant types, Category, Lender, Next review date, Product name, Secured loan, Status | Empty, invalid, valid, cancel |  | Not Run |
| FRM-010 | admin | QueuesPage | Add member, Branch, Code, Kind, Name, Team | Empty, invalid, valid, cancel |  | Not Run |
| FRM-011 | admin | TeamsPage | Branch (empty = cross-branch), Manager, Members, Name, Search name, Status | Empty, invalid, valid, cancel |  | Not Run |
| FRM-012 | admin | TelecallerRoutingFields | Pincode prefixes, Telecaller languages | Empty, invalid, valid, cancel |  | Not Run |
| FRM-013 | applications | AaRequestPanel | From, To | Empty, invalid, valid, cancel |  | Not Run |
| FRM-014 | applications | ApplicationDetailPage | Cancel reason, Closing note (optional), Hold until (optional), Product, Product version, Reason, Reason for sending back, Reopen reason, Withdrawal reason | Empty, invalid, valid, cancel |  | Not Run |
| FRM-015 | applications | ApplicationFileCards | Customer type, Full name, Mobile (optional), Operations owner, Reason for the change, Relationship to the primary applicant, Role, Sales owner | Empty, invalid, valid, cancel |  | Not Run |
| FRM-016 | applications | ApplicationsPage | Hold, On hold, Status | Empty, invalid, valid, cancel |  | Not Run |
| FRM-017 | applications | CollateralCard | Address, Appraisal date (optional), City, Estimated market value (₹), Occupancy (optional), Ownership, Property type, State | Empty, invalid, valid, cancel |  | Not Run |
| FRM-018 | applications | EligibilityInputsPanel | Accepted income document, Credit score (300 to 900), Declared monthly income (INR), Report date, Report reference, Source of declared income, Verified monthly income (INR) | Empty, invalid, valid, cancel |  | Not Run |
| FRM-019 | applications | FeeDisclosureCard | How it was shown, Lender | Empty, invalid, valid, cancel |  | Not Run |
| FRM-020 | applications | InsuranceCard | Cover, Insurer, Premium (₹), Remove insurance | Empty, invalid, valid, cancel |  | Not Run |
| FRM-021 | applications | LenderMatchesCard | Case created, Manager override, Reason | Empty, invalid, valid, cancel |  | Not Run |
| FRM-022 | applications | NewApplicationDialog | Applicant type, Product category, Requested amount (INR), Tenure in months (optional) | Empty, invalid, valid, cancel |  | Not Run |
| FRM-023 | applications | VariantFields | Current EMI (₹), Current lender, EMIs paid, Loan type, Outstanding principal (₹), Tops up | Empty, invalid, valid, cancel |  | Not Run |
| FRM-024 | applications | ApplicantsTab | Constitution, Employment, Income after EMIs, Monthly EMIs, Monthly income, Years in work | Empty, invalid, valid, cancel |  | Not Run |
| FRM-025 | applications | EligibilityTab | Borrower age, Existing FOIR, LTV of the request, Not recorded, Property value | Empty, invalid, valid, cancel |  | Not Run |
| FRM-026 | applications | LoanFileHeader | Applicant type, Branch, Category, On hold, Product, Purpose, Tenure | Empty, invalid, valid, cancel |  | Not Run |
| FRM-027 | applications | LoanRequestFields | Applicant type, Loan amount (₹), Product, Purpose, Tenure (months), Version in force | Empty, invalid, valid, cancel |  | Not Run |
| FRM-028 | applications | OverviewPanel | Amount requested, Applicant type, Applicants, Documents, Edit, Eligibility, Loan type, Manage applicants, Open collateral, Open eligibility, Open the checklist, Opened, Purpose, Security … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-029 | approvals | ApprovalsPage | Finance, Support access | Empty, invalid, valid, cancel |  | Not Run |
| FRM-030 | audit | AuditSearchPage | Action, Actor / User, Audit Purpose / Regulation Reference, Copy Current Hash, Copy Event ID, Copy Previous Hash, Cryptographically Sealed, Date From, Date To, Entity ID, Entity Type, Field-by-Field Changes (Diff), Sealed, Side-by-Side State Payloads … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-031 | automation | AutomationDetailPage | Description, Move step down, Move step up, Opens this page (optional), Remove step, Review Comments, Review Decision, Rule Name, Skippable, When should this rule run?, Why is this version needed? | Empty, invalid, valid, cancel |  | Not Run |
| FRM-032 | automation | AutomationListPage | Description, Entity Type, Execution Mode, Rule Code, Rule Name, Select Lead, Select Loan Application, Status, Subject Entity Type, Trigger / Execute, Trigger Type, View Details & Versions | Empty, invalid, valid, cancel |  | Not Run |
| FRM-033 | commission | CommissionDashboardPage | 1. Commission Plans, 2. Calculations & Connector Payables, 3. Recalculation Proposals, 4. Rate Slabs, Attributed Connector, Calculation Basis, Clawback Amount (₹), Clawback Window (Days), Commission Rate (e.g. 0.015 for 1.5%), Commission plan, Disbursement Basis Amount (₹), Disbursement Tranche ID, Evidence Reference, Lender … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-034 | commission | CommissionSlabEditor | Effective from, Flat amount (₹), Pays, Product, Rate (%), This month's volume (₹), This tranche (₹), Volume from (₹), Volume to (₹) | Empty, invalid, valid, cancel |  | Not Run |
| FRM-035 | configuration | ConfigurationPage | Branch Code, Branch Management, Branch Name, Branch Status, Business Hours End, Business Hours Start, Business masters, Data Retention (Days), Default SLA (Minutes), Lead Routing Mode, Legal Constitution, Operational Parameters, Organisation Legal Name, Organization & Operations … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-036 | configuration | MastersPanel | Added by you, Changed by you, Code, List, New value, Standard | Empty, invalid, valid, cancel |  | Not Run |
| FRM-037 | configuration | ReasonMastersPanel | Active, Code, Label, List, New reason, Order, Retired | Empty, invalid, valid, cancel |  | Not Run |
| FRM-038 | connectors | ConnectorDashboard | From, To | Empty, invalid, valid, cancel |  | Not Run |
| FRM-039 | connectors | ConnectorOverviewTab | Branch, Connector type, Contact person, Created, Email, Legal name, Mobile, Relationship manager | Empty, invalid, valid, cancel |  | Not Run |
| FRM-040 | connectors | ConnectorPage | Account Holder Name, Account Number (9-18 digits), Adjudication Findings & Notes, Branch, Connector Entity Type, Contact Person, Directory, Disabled, Email, IFSC Code, Invite a portal user after saving, Justification Reason, Lead, Legal Entity Name … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-041 | connectors | ConnectorPortalPage | Borrower Full Name, Category, Consent Verification OTP, Indicative Loan Amount (INR), Loan Product, Mobile Number (10 digits), Under dispute, What is wrong? | Empty, invalid, valid, cancel |  | Not Run |
| FRM-042 | connectors | ConnectorPortalUsers | Email, Full name, Mobile (optional), Reason | Empty, invalid, valid, cancel |  | Not Run |
| FRM-043 | connectors | ConnectorTaxSection | Certificate rate (%), Lower-deduction certificate, Valid from, Valid to | Empty, invalid, valid, cancel |  | Not Run |
| FRM-044 | connectors | ConnectorVerificationTab | Check, Consent notice version, Evidence reference, How it was given, Masked identifier (optional), Notes (optional), Result, Valid until (optional), What was checked and seen | Empty, invalid, valid, cancel |  | Not Run |
| FRM-045 | customers | CustomerConsents | Channel, Credit bureau, Evidence Reference (Optional), Notice Version, Purpose, Target Lender *, Verification Agency / Target * | Empty, invalid, valid, cancel |  | Not Run |
| FRM-046 | customers | CustomerDetailPage | Customer sections, Full Legal Name, Home Branch | Empty, invalid, valid, cancel |  | Not Run |
| FRM-047 | customers | CustomerListPage | Party Type, Status | Empty, invalid, valid, cancel |  | Not Run |
| FRM-048 | customers | CustomerProfileTabs | Addresses, Date of birth, Identity, Profile, Reason | Empty, invalid, valid, cancel |  | Not Run |
| FRM-049 | dashboard | ComplianceDashboard | Compliance & DPDP, ● Audit Cryptochain Active | Empty, invalid, valid, cancel |  | Not Run |
| FRM-050 | dashboard | LoanOpsDashboard | Loan Ops, ● Underwriting Engine | Empty, invalid, valid, cancel |  | Not Run |
| FRM-051 | dashboard | PlatformSuperAdminDashboard | ACTIVE, ONLINE, Refresh telemetry from platform APIs, Region: ap-south-1, UP, Zero Business Data Projection | Empty, invalid, valid, cancel |  | Not Run |
| FRM-052 | dashboard | RMDashboard | QUALIFIED, RM Portfolio, ● Origination Sync | Empty, invalid, valid, cancel |  | Not Run |
| FRM-053 | dashboard | SalesExecDashboard | Field Sales, ● Pipeline Active | Empty, invalid, valid, cancel |  | Not Run |
| FRM-054 | dashboard | VerifierDashboard | Verification Cell, ● Automated OCR Sync | Empty, invalid, valid, cancel |  | Not Run |
| FRM-055 | dashboard | DashboardDateFilter | all time, dashboard date range, quarter, this month, this week, today | Empty, invalid, valid, cancel |  | Not Run |
| FRM-056 | dashboard | DsaDashboardCards | Earned, Month, Received, Received over earned, Short | Empty, invalid, valid, cancel |  | Not Run |
| FRM-057 | document-sharing | DocumentSharingPage | ACTIVE, COMPLETED, Case Share Packages, Contact Email, Contact Name, Customer Upload Links, EXPIRED, Expires In, LOCKED, Lender, Max Uploads, Purpose, REVOKED, Recipient ID … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-058 | document-sharing | PublicUploadPage | 6-Digit Verification Code, Optional, Required, Select Checklist Item, Selected for Upload, Uploaded | Empty, invalid, valid, cancel |  | Not Run |
| FRM-059 | documents | ChecklistItemActions | Comment, Mark as, Reason, Reason code (needed to reject), Valid until (optional, on accept) | Empty, invalid, valid, cancel |  | Not Run |
| FRM-060 | documents | DocumentTypesPage | Category, Code, Instructions for the uploader (optional), Largest file (MB), Name, Retention class, Sensitivity, Valid for (months) | Empty, invalid, valid, cancel |  | Not Run |
| FRM-061 | feedback | FeedbackPage | Days after disbursement, From, Group by, Low scores, Reason, Report, Settings, Show, To | Empty, invalid, valid, cancel |  | Not Run |
| FRM-062 | fraud | NegativeListPage | Kind, Reason, Show | Empty, invalid, valid, cancel |  | Not Run |
| FRM-063 | grievances | ComplaintDetailPage | Category, Due date, Lender, Lender's reference, Owner, Reason, Written resolution | Empty, invalid, valid, cancel |  | Not Run |
| FRM-064 | grievances | ComplaintsPage | Category, Channel, Complainant Type, Due date, Lead, Loan Application, Status, What the customer said | Empty, invalid, valid, cancel |  | Not Run |
| FRM-065 | import-export | ImportExportPage | Bulk Import Wizard, Data Exports, Existing data, Export Entity / Dataset, Export Scope, File Format, Lender whose sheet this is, Rollback Reason, Target Entity | Empty, invalid, valid, cancel |  | Not Run |
| FRM-066 | import-export | MisMappingEditor | Column heading, Dates are written, Holds, Means, Remove column, Remove stage word, The bank writes | Empty, invalid, valid, cancel |  | Not Run |
| FRM-067 | integrations | IntegrationsPage | All Environments, Connection Status, Production, Provider, Refresh Feeds, Sandbox (Isolated), Standard Capability, Target Environment | Empty, invalid, valid, cancel |  | Not Run |
| FRM-068 | invoices | InvoicesPage | Accounting month, Counterparty ID, DRAFT, Direction, Due Date, Filter by Connector, From Connector, From Date, GST Rate (%), HSN / SAC, ISSUED, Invoice Amount (INR), Invoice Date, Invoice Number … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-069 | lead-sources | LeadSourcesPage | Branch for new leads, Campaign, Default loan type, Facebook app secret, Lead field, Name, New Facebook app secret, Not used, Privacy notice version on the form, Provider, Provider field, Secret, Verify token, Webhook URL | Empty, invalid, valid, cancel |  | Not Run |
| FRM-070 | leads | CallQueuePage | High, In queue | Empty, invalid, valid, cancel |  | Not Run |
| FRM-071 | leads | DuplicateReviewsPage | Customers, Different people, Leads, Merge, Not a duplicate, Reason, Same person | Empty, invalid, valid, cancel |  | Not Run |
| FRM-072 | leads | EnquiryPanel | Enquiry outcome, Follow-up date, Note (optional), Reason, Time (India), retired | Empty, invalid, valid, cancel |  | Not Run |
| FRM-073 | leads | LeadCreate | Campaign, Consent Channel, Consent Evidence Reference, Consent Purpose, Email, Full Name, Indicative Amount (INR), Mobile Number, Notice Version, Preferred language, Priority, Product Category, Source, Sub Source … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-074 | leads | LeadDetail | Applicant Type, Disqualification Reason, Monthly Income (INR), Reason, Reason Code, Requested Loan Amount (INR), Tenure (months) | Empty, invalid, valid, cancel |  | Not Run |
| FRM-075 | leads | LeadEditDialog | Full name, Preferred language, Priority | Empty, invalid, valid, cancel |  | Not Run |
| FRM-076 | leads | LeadList | Order, Owner / Staff, State | Empty, invalid, valid, cancel |  | Not Run |
| FRM-077 | leads | TelecallerActions | Callback date, Note, Outcome, Reason, Time (India), Why not interested? | Empty, invalid, valid, cancel |  | Not Run |
| FRM-078 | lender-cases | DedupePanel | Lender reference, Note, Outcome | Empty, invalid, valid, cancel |  | Not Run |
| FRM-079 | lender-cases | LenderAttemptFields | Empanelment, Lender, Product, Product version | Empty, invalid, valid, cancel |  | Not Run |
| FRM-080 | lender-cases | LenderCaseDetailPage | Answered, Built, Channel, Consents relied on, Created, Decline reason, Frozen, Kind, Last status change, Lender, Lender reference, Open, Package built, Record version … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-081 | lender-cases | LenderCaseListPage | Application, Channel, Status | Empty, invalid, valid, cancel |  | Not Run |
| FRM-082 | lender-cases | LenderCasePanel | Application, Attach documents, Decline Reason Code, Lender Reference / Application Number, Query Description, Reason / Remarks Note, Response Details, Submission Channel, Target Status | Empty, invalid, valid, cancel |  | Not Run |
| FRM-083 | lender-cases | LenderFeesCard | Amount (INR), Fee, Lender receipt ref, Mode | Empty, invalid, valid, cancel |  | Not Run |
| FRM-084 | lender-emails | LenderEmailsPage | Lender case ID, Lender's reason, Status | Empty, invalid, valid, cancel |  | Not Run |
| FRM-085 | lenders | LenderApiConnectionCard | Credential reference (vault), Environment, Lender API address (https), Lender's word, Means, Provider, Remove this word, Timeout (ms, optional) | Empty, invalid, valid, cancel |  | Not Run |
| FRM-086 | lenders | LenderDetailPage | Agreement Document ID / Storage Ref, Channel, Contact Name, DSA Code, Email, Lender Legal Name, Lender Type, Level, New end date, Permitted Product Categories, Phone, RBI / Regulator Reference, Role, Standing Status … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-087 | lenders | LenderEmailRuleCard | Reference pattern, Remove word, Rule on, Sender domain, Status, Subject contains (optional), Word or phrase | Empty, invalid, valid, cancel |  | Not Run |
| FRM-088 | lenders | LenderListPage | Lender Legal Name, Lender Type, RBI / Regulator Reference, Reason, Search Lenders, Status, Type | Empty, invalid, valid, cancel |  | Not Run |
| FRM-089 | lenders | LenderPackProfileCard | Add a document type, File name pattern, Merge into one PDF, Move down, Move up, Remove | Empty, invalid, valid, cancel |  | Not Run |
| FRM-090 | lenders | LenderPoliciesCard | Product, Product version | Empty, invalid, valid, cancel |  | Not Run |
| FRM-091 | lenders | LenderStatementMappingCard | Date format, Reversals written as, Sheet name, The file starts with a header row | Empty, invalid, valid, cancel |  | Not Run |
| FRM-092 | messaging | CampaignForm | Approved template, Channel, Code, Name, Unit | Empty, invalid, valid, cancel |  | Not Run |
| FRM-093 | messaging | MessageComposer | Approved Template, Channel, Recipient Email, Recipient Mobile Number (E.164), Select Customer, Select Lead, Select Loan Application, Subject Type | Empty, invalid, valid, cancel |  | Not Run |
| FRM-094 | messaging | MessagingPage | Campaigns, Delivery History, Dispatch & Send Guard, Message Templates, No sender name, SIMULATED — NOT SENT | Empty, invalid, valid, cancel |  | Not Run |
| FRM-095 | messaging | TemplateChannelFields | DLT entity id (optional), DLT template id, Email subject | Empty, invalid, valid, cancel |  | Not Run |
| FRM-096 | messaging | TemplateEditor | Category, Channel, I meant to use these variables, Language, Template Body, Template Code | Empty, invalid, valid, cancel |  | Not Run |
| FRM-097 | messaging | TemplateRegistrationCell | DLT registered, No DLT id | Empty, invalid, valid, cancel |  | Not Run |
| FRM-098 | notifications | NotificationCenter | All, Notification Preferences, Open notifications center | Empty, invalid, valid, cancel |  | Not Run |
| FRM-099 | notifications | NotificationPreferencesDialog | Daily Digest (Summary once per day), Email Delivery, Immediate (Real-time as events occur), SMS Delivery, WhatsApp Delivery | Empty, invalid, valid, cancel |  | Not Run |
| FRM-100 | partner-portal | InvitePartnerDialog | Link works for, Sign-up link, Who is it for? (only you see this) | Empty, invalid, valid, cancel |  | Not Run |
| FRM-101 | partner-portal | PartnerSignupPage | I have read and accept this, You are a | Empty, invalid, valid, cancel |  | Not Run |
| FRM-102 | partner-portal | PartnerSignupQueue | Address, Bank account (as given), Code of conduct, Contact person, E-mail, GSTIN, Mobile, PAN, Type, Why is it rejected? | Empty, invalid, valid, cancel |  | Not Run |
| FRM-103 | payouts | PayoutsDashboardPage | Bank UTR / Transaction Reference, Decision, Failure Reason, Reviewer Comments, Select Sourcing Connector, Status | Empty, invalid, valid, cancel |  | Not Run |
| FRM-104 | performance | LeaderboardPage | Pending, Period, Ranking Status: Blocked | Empty, invalid, valid, cancel |  | Not Run |
| FRM-105 | performance | PerformanceDashboardPage | Filter Branch ID, Period | Empty, invalid, valid, cancel |  | Not Run |
| FRM-106 | platform-admin | CreateTenantDialog | Legal name, Owner e-mail, Owner name, Starting roles, Tenant slug, Type | Empty, invalid, valid, cancel |  | Not Run |
| FRM-107 | platform-admin | PlatformConsolePage | Access Duration (Hours - Max 4.0h), Background Jobs, Catalogue List, Code, Current Candidate: v0.1.0-rc.1, Feature Flags, Incident Reference, Justification & Reason, Label, Master Data, Node.js Engine, Optimistic Concurrency (If-Match) Active, Reason for Pause, Reason for Resume … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-108 | platform-admin | TenantDetailPage | Feature Flags, Overview, Support view, Users | Empty, invalid, valid, cancel |  | Not Run |
| FRM-109 | platform-admin | UsersTab | Search name or email, Tenant | Empty, invalid, valid, cancel |  | Not Run |
| FRM-110 | privacy | DataBreachesTab | Closure note, Detected at, How it was contained, People affected (estimate), Severity, Status, Title, What happened | Empty, invalid, valid, cancel |  | Not Run |
| FRM-111 | privacy | PrivacyDashboard | Append-Only, Consent Purpose, Consent Verification Auditor, Customer, DPDP Minimization, Data Breaches (DPDP), Data Classification & Masking, Data Sharing Inventory (ENT-100), Data-Principal Rights (DSR), Email Address, Filter by Application, Free Text Notes (Aadhaar Leak Blocker), Lead, Limitation Act … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-112 | products | ProductCataloguePage | Category, Illustrative Interest Rate, Lender, Max Loan Amount (₹), Max Tenure (Months), Min Loan Amount (₹), Min Tenure (Months), Processing Fee Text, Product Category, Product Name, Reason, Search Products, Secured Facility, Select Lender … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-113 | products | ProductDetailPage | Document Master Profile ID, Effective From Date, Fee Text, Illustrative Rate Text, Max Loan Amount (₹), Max Tenure (Months), Min Loan Amount (₹), Min Tenure (Months) | Empty, invalid, valid, cancel |  | Not Run |
| FRM-114 | reconciliation | ReconciliationDashboardPage | Adjustment Amount (₹), Adjustment Reason, Adjustment Type, Adjustments & SOD-07, Bank Reference Number (UTR / Ref), Bank Settlement, Batch ID, Commission Matches, Connector / Partner, Dispute Reason, Disputes & Holds, Evidence Reference (URL / Pack ID), Exceptions Workbench, Feed Format … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-115 | reporting | MisExtractsPanel | Branch, Frequency, Lender, Recipient emails, To | Empty, invalid, valid, cancel |  | Not Run |
| FRM-116 | reporting | ReportingPage | Branch Scoping ID (optional), Daily Control Totals, Data Squad, Delivery Frequency, Export Entity Type, Exports & Schedules (ENT-111), File Format, Metric Registry (ENT-094), Multi-Category Dashboards, Output Format, Period (YYYY-MM), RLS Enforced, Recipient Email Address, Report … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-117 | rules | DecisionRecordsListPage | Decision Key, Status | Empty, invalid, valid, cancel |  | Not Run |
| FRM-118 | rules | RuleSetDetailPage | Change Reason, Clone from Existing Version, Expected Outputs (JSON), Expected Status, Hit Policy, Input Facts (JSON), Test Case Name | Empty, invalid, valid, cancel |  | Not Run |
| FRM-119 | rules | RuleVersionDetailPage | Approval Seat, Change Reason, Effective From (optional, ISO Timestamp), Hit Policy, Publication Reason, Reinstatement Justification, Review Action, Reviewer Comments, Submission Notes, Suspension Reason, Synthetic Facts (JSON) | Empty, invalid, valid, cancel |  | Not Run |
| FRM-120 | rules | RulesListPage | Decision Key, Decision Key *, Decision Registry, Rule Set Name, Rule Sets, Scope Reference ID, Scope Type, Scope Type *, Status | Empty, invalid, valid, cancel |  | Not Run |
| FRM-121 | sanctions | KfsReceiptCard | How, Lender's KFS reference (optional), Proof, Received on | Empty, invalid, valid, cancel |  | Not Run |
| FRM-122 | sanctions | PostSanctionTab | Agreement e-sign, Condition, Document, Due, Kind, eNACH mandate | Empty, invalid, valid, cancel |  | Not Run |
| FRM-123 | sanctions | SanctionsPanel | Benchmark Reference (e.g. Repo + 2.25%), Cancellation Reason, Conditions Precedent (one per line), Disbursed Date, Exception Approved, Exception Reason / Justification, Fee Structure (e.g. 0.5% + GST), Interest Rate (% p.a.), Replacement Amount (₹), Return Comment / Reason, Sanction Amount (₹), Sanction Date, Tenure (Months), Tranche Amount (₹) … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-124 | staff-incentives | StaffIncentivesPage | Adjustment (₹), Close, Each slab pays, First month, From %, Last month (optional), Month, Monthly runs, Name, Paid on, Paid to, Plans, Reason, Role code … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-125 | support | ReportProblemButton | How urgent?, Title, What happened?, What kind of problem? | Empty, invalid, valid, cancel |  | Not Run |
| FRM-126 | support | SupportPages | Priority, Report a problem, SLA breached only, Status | Empty, invalid, valid, cancel |  | Not Run |
| FRM-127 | targets | TargetsPage | All, Approved, Dimension ID, Dimension Type, Metric Code, Pending Approval, Period, Period (YYYY-MM or YYYY-Q#), Rejected, Rejection Reason, Superseded, Target Branch, Target Loan Product, Target User / Agent … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-128 | tasks | TaskDialogs | About, Due, Follow-up due, Follow-up title (optional), Follow-up type, Lead, Note, Outcome, Owner, Priority, SLA class, Schedule a follow-up, Title, Type | Empty, invalid, valid, cancel |  | Not Run |
| FRM-129 | tasks | TaskList | All Visible, Mine, Queues, Status | Empty, invalid, valid, cancel |  | Not Run |
| FRM-130 | telephony | TelephonySettingsPage | Mobile number, Status, User | Empty, invalid, valid, cancel |  | Not Run |
| FRM-131 | users | DeleteAccountDialog | Hand over open work to, Reason | Empty, invalid, valid, cancel |  | Not Run |
| FRM-132 | users | UserCreatePage | Full Name, Mobile Number (E.164 format), Primary Branch, Work Email Address | Empty, invalid, valid, cancel |  | Not Run |
| FRM-133 | users | UserDetailPage | Account Status, Assignment Scope, Audit & Details, Display Name, Email Address (Locked), Mobile Number (E.164 format), Operational Availability, Primary Branch, Profile Settings, Role | Empty, invalid, valid, cancel |  | Not Run |
| FRM-134 | users | UserListPage | Branch, Status | Empty, invalid, valid, cancel |  | Not Run |
| FRM-135 | verifications | ConsentSelect | Consent record id (cnst_…), Verification consent | Empty, invalid, valid, cancel |  | Not Run |
| FRM-136 | verifications | RunCheckPanel | Check, Check is about, Evidence reference, Identifier, Name match, Provider reference | Empty, invalid, valid, cancel |  | Not Run |
| FRM-137 | verifications | VerificationCreateDialog | Initial Instructions / Scope Summary, Loan Application, Priority, Verification Type | Empty, invalid, valid, cancel |  | Not Run |
| FRM-138 | verifications | VerificationDetailPage | Assigned Staff Member, Attestation Note, Detailed Verification Findings, Mandatory, Mark Final Status, Reject Reason, Rejection Reason, Review Verdict, Status, Verdict / Outcome | Empty, invalid, valid, cancel |  | Not Run |
| FRM-139 | verifications | VerificationListPage | Priority, Status, Verification Type | Empty, invalid, valid, cancel |  | Not Run |
| FRM-140 | verifications | VerificationPage | Check Type, Evidence Reference, FLAGGED, INCONCLUSIVE, Masked Identifier, Match Confidence Score (%), Method, Purpose, REJECTED, Result, Reviewer Notes, Status Description, Subject ID, Subject Type … | Empty, invalid, valid, cancel |  | Not Run |
| FRM-141 | verifications | BureauCard | Active accounts, Bureau, Cost of the pull, Enquiries, last 6 months, Highest days past due, last 12 months, Monthly EMIs, Report date, Vendor reference | Empty, invalid, valid, cancel |  | Not Run |
| FRM-142 | visits | VisitsPage | Move down, Move up, My day, Note (optional), Share my location with this visit, Team, Visit date, Visit to, Why was it missed? | Empty, invalid, valid, cancel |  | Not Run |
| FRM-143 | workforce | WorkforcePage | Attendance Notes (Optional), My attendance, Team | Empty, invalid, valid, cancel |  | Not Run |

## Error handling

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ERR-01 | API down | Stop network (DevTools offline) | 1) Click any list screen | — | Friendly error with retry; no blank page |  | Not Run |  |  |
| ERR-02 | 403 page | Role without access | 1) Type a refused route | — | "You do not have permission to access this page" | 39 refused routes each showed "You do not have permission" | Pass | Browser run 10 Dec 2026 |  |
| ERR-03 | 404 page | — | 1) Type /no-such-page | — | Not-found page with a way home |  | Not Run |  |  |
| ERR-04 | Server error shows a reference | — | 1) Trigger any 5xx in a test environment | — | Message shows the correlation ID; no stack trace |  | Not Run |  |  |
