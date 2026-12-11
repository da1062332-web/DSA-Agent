# 11 — Bug Report Template

Copy this block for each defect. One defect per report. Never include passwords, tokens or real personal data.

```
Bug ID:            BUG-YYYYMMDD-NN
Title:             <screen> — <what goes wrong>, in one line
Linked test case:  e.g. RBAC-RM-ROUTE, BTN-123, ISO-004
Module / Page:     e.g. Leads / /leads/:id
Role and login:    e.g. Relationship manager (rm@…)
Environment:       local (localhost:5173) or hosted; branch and commit
Browser / device:  e.g. Chrome 131, Windows 11, 1440×900
Severity:          Critical | High | Medium | Low
Priority:          P1 | P2 | P3
Preconditions:     data or settings needed
Steps to reproduce:
  1.
  2.
  3.
Expected result:
Actual result:
Frequency:         Always | Sometimes (x of y) | Once
Evidence:          screenshot / screen recording / correlation ID from the error
API details:       method, path, status code, error code (no tokens)
Workaround:
Reported by / date:
Assigned to:       owner from the Developer Assignment Matrix
Status:            New | Open | Fixed | Retest | Closed | Won't fix
```

## Severity guide

| Severity | Meaning | Examples |
| --- | --- | --- |
| Critical | Data leak, security hole, data loss, or the main workflow cannot be completed | Another RM's customer visible; tenant data crossing; audit chain broken |
| High | A key feature is wrong with no workaround | Evidence pack empty; role can do what it must not |
| Medium | Feature wrong but a workaround exists | Wrong count on a card; filter ignores one value |
| Low | Cosmetic or wording | Typo; alignment |

## Open defects carried into this cycle (10 Dec)

| ID | Title | Severity | Owner | State |
| --- | --- | --- | --- | --- |
| O-14 | Evidence pack download returns only a receipt | High | Akash / Dev 1 | Awaiting approval |
| O-13 | Verify chain reports false BROKEN_CHAIN when seq numbers have gaps | High | Akash | Awaiting approval |
| O-17 | Verifier account removed outside the app | High (process) | Admin | Awaiting confirmation |
| O-18 | Application shows Disbursed before disbursement is verified — reproduced 11 Dec; cause: sanctions/service.ts recordTranche rolls up status (~l.515–532) | Medium–High | Business + Sanctions owner | Decision needed |
| O-01 | RM cannot see credit reports of own customers | Medium | Prathamesh | Awaiting approval |
| O-08 | Tranche amount format | Low | Sanctions owner | Later |
| F-06 | Document review comment accepts PAN/Aadhaar patterns | High | Documents owner | New 11 Dec |
| F-07 | Tranche evidence document ID not validated; no bank-advice document type | Medium | Sanctions owner | New 11 Dec |
| F-08 | Update Status offers DISBURSED directly | Low | Lender-cases owner | New 11 Dec |
| F-09 | Lender query/response not audited as lender-case events | Low | Lender-cases owner | New 11 Dec |
| F-10 | Inconsistent date formats | Low | Web | New 11 Dec |
