# 01 — Role-Wise Login Testing

Module: Authentication (Supabase Auth). Page: `/login`, then the role's home. Run every table with its own login.

## Tenant admin (Blocked: no user holds this role in Qloax)

Role: `ROLE-TENANT-ADMIN`. Test login: not assigned in Qloax.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| LGN-TENANTADMIN-01 | Valid login | Account active | Open the app; enter the e-mail and password; click Sign in | Valid credentials | Signs in; lands on: Home dashboard for a customer tenant; sidebar shows only the screens in document 02 for this role; top bar shows the user name and role | No user holds Tenant admin in Qloax | Blocked | Browser run 10 Dec 2026 |  |
| LGN-TENANTADMIN-02 | Wrong password | — | Enter the e-mail and a wrong password; click Sign in | Wrong password | Refused with a clear message; no session created; password field not echoed anywhere | No user holds Tenant admin in Qloax | Blocked | Browser run 10 Dec 2026 |  |
| LGN-TENANTADMIN-03 | Unknown e-mail | — | Enter an e-mail that does not exist and any password; click Sign in | nobody@example.com | Refused with the same generic message as a wrong password (no account enumeration) | No user holds Tenant admin in Qloax | Blocked | Browser run 10 Dec 2026 |  |
| LGN-TENANTADMIN-04 | Empty fields | — | Leave both fields empty; click Sign in | — | Sign in blocked; required-field messages shown | No user holds Tenant admin in Qloax | Blocked | Browser run 10 Dec 2026 |  |
| LGN-TENANTADMIN-05 | Loading state | — | Enter valid credentials; click Sign in once and watch the button | Valid credentials | Button shows a loading state and cannot be clicked twice | No user holds Tenant admin in Qloax | Blocked | Browser run 10 Dec 2026 |  |
| LGN-TENANTADMIN-06 | Name and role shown | Signed in | Look at the top-right profile area | — | Shows the display name and the role "Tenant admin" | No user holds Tenant admin in Qloax | Blocked | Browser run 10 Dec 2026 |  |
| LGN-TENANTADMIN-07 | Session survives refresh | Signed in | Press F5 on any screen | — | Still signed in on the same screen | No user holds Tenant admin in Qloax | Blocked | Browser run 10 Dec 2026 |  |
| LGN-TENANTADMIN-08 | Logout | Signed in | Profile menu → Sign out | — | Returns to the login page | No user holds Tenant admin in Qloax | Blocked | Browser run 10 Dec 2026 |  |
| LGN-TENANTADMIN-09 | Back button after logout | Just signed out | Press the browser Back button | — | No data screen is shown; login page appears again | No user holds Tenant admin in Qloax | Blocked | Browser run 10 Dec 2026 |  |
| LGN-TENANTADMIN-10 | Direct URL after logout | Signed out | Type a screen address such as /leads | — | Redirected to the login page | No user holds Tenant admin in Qloax | Blocked | Browser run 10 Dec 2026 |  |
| LGN-TENANTADMIN-11 | Session expiry | Signed in | Leave the tab idle past the token lifetime (about 1 hour) and click a menu item | — | Session refreshes silently or the user is asked to sign in again; no data error | No user holds Tenant admin in Qloax | Blocked | Browser run 10 Dec 2026 |  |
| LGN-TENANTADMIN-12 | Access after a permission change | Owner can edit roles (step-up MFA on) | Owner removes one screen permission from this role; this user refreshes | — | The screen disappears from the sidebar and its address shows "You do not have permission" | No user holds Tenant admin in Qloax | Blocked | Browser run 10 Dec 2026 | Blocked while step-up MFA is off: role changes are refused by design |

## Owner (DSA owner / Org owner)

Role: `ROLE-ORG-OWNER`. Test login: Qloax Owner.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| LGN-ORGOWNER-01 | Valid login | Account active | Open the app; enter the e-mail and password; click Sign in | Valid credentials | Signs in; lands on: Home dashboard for a customer tenant; sidebar shows only the screens in document 02 for this role; top bar shows the user name and role | Tester signed in; GET /v1/me returned Qloax Owner with role ROLE-ORG-OWNER | Pass | Browser run 10 Dec 2026 |  |
| LGN-ORGOWNER-02 | Wrong password | — | Enter the e-mail and a wrong password; click Sign in | Wrong password | Refused with a clear message; no session created; password field not echoed anywhere |  | Not Run |  |  |
| LGN-ORGOWNER-03 | Unknown e-mail | — | Enter an e-mail that does not exist and any password; click Sign in | nobody@example.com | Refused with the same generic message as a wrong password (no account enumeration) |  | Not Run |  |  |
| LGN-ORGOWNER-04 | Empty fields | — | Leave both fields empty; click Sign in | — | Sign in blocked; required-field messages shown |  | Not Run |  |  |
| LGN-ORGOWNER-05 | Loading state | — | Enter valid credentials; click Sign in once and watch the button | Valid credentials | Button shows a loading state and cannot be clicked twice |  | Not Run |  |  |
| LGN-ORGOWNER-06 | Name and role shown | Signed in | Look at the top-right profile area | — | Shows the display name and the role "Owner (DSA owner / Org owner)" |  | Not Run |  |  |
| LGN-ORGOWNER-07 | Session survives refresh | Signed in | Press F5 on any screen | — | Still signed in on the same screen |  | Not Run |  |  |
| LGN-ORGOWNER-08 | Logout | Signed in | Profile menu → Sign out | — | Returns to the login page |  | Not Run |  |  |
| LGN-ORGOWNER-09 | Back button after logout | Just signed out | Press the browser Back button | — | No data screen is shown; login page appears again |  | Not Run |  |  |
| LGN-ORGOWNER-10 | Direct URL after logout | Signed out | Type a screen address such as /leads | — | Redirected to the login page |  | Not Run |  |  |
| LGN-ORGOWNER-11 | Session expiry | Signed in | Leave the tab idle past the token lifetime (about 1 hour) and click a menu item | — | Session refreshes silently or the user is asked to sign in again; no data error |  | Not Run |  |  |
| LGN-ORGOWNER-12 | Access after a permission change | Owner can edit roles (step-up MFA on) | Owner removes one screen permission from this role; this user refreshes | — | The screen disappears from the sidebar and its address shows "You do not have permission" |  | Not Run |  | Blocked while step-up MFA is off: role changes are refused by design |

## Branch manager

Role: `ROLE-BRANCH-MGR`. Test login: Qloax Branch Manager.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| LGN-BRANCHMGR-01 | Valid login | Account active | Open the app; enter the e-mail and password; click Sign in | Valid credentials | Signs in; lands on: Home dashboard for a customer tenant; sidebar shows only the screens in document 02 for this role; top bar shows the user name and role | Tester signed in; GET /v1/me returned Qloax Branch Manager with role ROLE-BRANCH-MGR | Pass | Browser run 10 Dec 2026 |  |
| LGN-BRANCHMGR-02 | Wrong password | — | Enter the e-mail and a wrong password; click Sign in | Wrong password | Refused with a clear message; no session created; password field not echoed anywhere |  | Not Run |  |  |
| LGN-BRANCHMGR-03 | Unknown e-mail | — | Enter an e-mail that does not exist and any password; click Sign in | nobody@example.com | Refused with the same generic message as a wrong password (no account enumeration) |  | Not Run |  |  |
| LGN-BRANCHMGR-04 | Empty fields | — | Leave both fields empty; click Sign in | — | Sign in blocked; required-field messages shown |  | Not Run |  |  |
| LGN-BRANCHMGR-05 | Loading state | — | Enter valid credentials; click Sign in once and watch the button | Valid credentials | Button shows a loading state and cannot be clicked twice |  | Not Run |  |  |
| LGN-BRANCHMGR-06 | Name and role shown | Signed in | Look at the top-right profile area | — | Shows the display name and the role "Branch manager" |  | Not Run |  |  |
| LGN-BRANCHMGR-07 | Session survives refresh | Signed in | Press F5 on any screen | — | Still signed in on the same screen |  | Not Run |  |  |
| LGN-BRANCHMGR-08 | Logout | Signed in | Profile menu → Sign out | — | Returns to the login page |  | Not Run |  |  |
| LGN-BRANCHMGR-09 | Back button after logout | Just signed out | Press the browser Back button | — | No data screen is shown; login page appears again |  | Not Run |  |  |
| LGN-BRANCHMGR-10 | Direct URL after logout | Signed out | Type a screen address such as /leads | — | Redirected to the login page |  | Not Run |  |  |
| LGN-BRANCHMGR-11 | Session expiry | Signed in | Leave the tab idle past the token lifetime (about 1 hour) and click a menu item | — | Session refreshes silently or the user is asked to sign in again; no data error |  | Not Run |  |  |
| LGN-BRANCHMGR-12 | Access after a permission change | Owner can edit roles (step-up MFA on) | Owner removes one screen permission from this role; this user refreshes | — | The screen disappears from the sidebar and its address shows "You do not have permission" |  | Not Run |  | Blocked while step-up MFA is off: role changes are refused by design |

## Team manager

Role: `ROLE-TEAM-MGR`. Test login: Qloax Team Manager.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| LGN-TEAMMGR-01 | Valid login | Account active | Open the app; enter the e-mail and password; click Sign in | Valid credentials | Signs in; lands on: Home dashboard for a customer tenant; sidebar shows only the screens in document 02 for this role; top bar shows the user name and role | Tester signed in; GET /v1/me returned Qloax Team Manager with role ROLE-TEAM-MGR | Pass | Browser run 10 Dec 2026 |  |
| LGN-TEAMMGR-02 | Wrong password | — | Enter the e-mail and a wrong password; click Sign in | Wrong password | Refused with a clear message; no session created; password field not echoed anywhere |  | Not Run |  |  |
| LGN-TEAMMGR-03 | Unknown e-mail | — | Enter an e-mail that does not exist and any password; click Sign in | nobody@example.com | Refused with the same generic message as a wrong password (no account enumeration) |  | Not Run |  |  |
| LGN-TEAMMGR-04 | Empty fields | — | Leave both fields empty; click Sign in | — | Sign in blocked; required-field messages shown |  | Not Run |  |  |
| LGN-TEAMMGR-05 | Loading state | — | Enter valid credentials; click Sign in once and watch the button | Valid credentials | Button shows a loading state and cannot be clicked twice |  | Not Run |  |  |
| LGN-TEAMMGR-06 | Name and role shown | Signed in | Look at the top-right profile area | — | Shows the display name and the role "Team manager" |  | Not Run |  |  |
| LGN-TEAMMGR-07 | Session survives refresh | Signed in | Press F5 on any screen | — | Still signed in on the same screen |  | Not Run |  |  |
| LGN-TEAMMGR-08 | Logout | Signed in | Profile menu → Sign out | — | Returns to the login page |  | Not Run |  |  |
| LGN-TEAMMGR-09 | Back button after logout | Just signed out | Press the browser Back button | — | No data screen is shown; login page appears again |  | Not Run |  |  |
| LGN-TEAMMGR-10 | Direct URL after logout | Signed out | Type a screen address such as /leads | — | Redirected to the login page |  | Not Run |  |  |
| LGN-TEAMMGR-11 | Session expiry | Signed in | Leave the tab idle past the token lifetime (about 1 hour) and click a menu item | — | Session refreshes silently or the user is asked to sign in again; no data error |  | Not Run |  |  |
| LGN-TEAMMGR-12 | Access after a permission change | Owner can edit roles (step-up MFA on) | Owner removes one screen permission from this role; this user refreshes | — | The screen disappears from the sidebar and its address shows "You do not have permission" |  | Not Run |  | Blocked while step-up MFA is off: role changes are refused by design |

## Relationship manager (RM)

Role: `ROLE-RM`. Test login: rm@qloax.com.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| LGN-RM-01 | Valid login | Account active | Open the app; enter the e-mail and password; click Sign in | Valid credentials | Signs in; lands on: Home dashboard for a customer tenant; sidebar shows only the screens in document 02 for this role; top bar shows the user name and role | Tester signed in; GET /v1/me returned Qloax Relationship Manager with role ROLE-RM | Pass | Browser run 10 Dec 2026 |  |
| LGN-RM-02 | Wrong password | — | Enter the e-mail and a wrong password; click Sign in | Wrong password | Refused with a clear message; no session created; password field not echoed anywhere |  | Not Run |  |  |
| LGN-RM-03 | Unknown e-mail | — | Enter an e-mail that does not exist and any password; click Sign in | nobody@example.com | Refused with the same generic message as a wrong password (no account enumeration) |  | Not Run |  |  |
| LGN-RM-04 | Empty fields | — | Leave both fields empty; click Sign in | — | Sign in blocked; required-field messages shown |  | Not Run |  |  |
| LGN-RM-05 | Loading state | — | Enter valid credentials; click Sign in once and watch the button | Valid credentials | Button shows a loading state and cannot be clicked twice |  | Not Run |  |  |
| LGN-RM-06 | Name and role shown | Signed in | Look at the top-right profile area | — | Shows the display name and the role "Relationship manager (RM)" |  | Not Run |  |  |
| LGN-RM-07 | Session survives refresh | Signed in | Press F5 on any screen | — | Still signed in on the same screen |  | Not Run |  |  |
| LGN-RM-08 | Logout | Signed in | Profile menu → Sign out | — | Returns to the login page |  | Not Run |  |  |
| LGN-RM-09 | Back button after logout | Just signed out | Press the browser Back button | — | No data screen is shown; login page appears again |  | Not Run |  |  |
| LGN-RM-10 | Direct URL after logout | Signed out | Type a screen address such as /leads | — | Redirected to the login page |  | Not Run |  |  |
| LGN-RM-11 | Session expiry | Signed in | Leave the tab idle past the token lifetime (about 1 hour) and click a menu item | — | Session refreshes silently or the user is asked to sign in again; no data error |  | Not Run |  |  |
| LGN-RM-12 | Access after a permission change | Owner can edit roles (step-up MFA on) | Owner removes one screen permission from this role; this user refreshes | — | The screen disappears from the sidebar and its address shows "You do not have permission" |  | Not Run |  | Blocked while step-up MFA is off: role changes are refused by design |

## Telecaller (sales executive)

Role: `ROLE-SALES-EXEC`. Test login: Qloax Telecaller.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| LGN-SALESEXEC-01 | Valid login | Account active | Open the app; enter the e-mail and password; click Sign in | Valid credentials | Signs in; lands on: Home dashboard for a customer tenant; sidebar shows only the screens in document 02 for this role; top bar shows the user name and role | Tester signed in; GET /v1/me returned Qloax Telecaller with role ROLE-SALES-EXEC | Pass | Browser run 10 Dec 2026 |  |
| LGN-SALESEXEC-02 | Wrong password | — | Enter the e-mail and a wrong password; click Sign in | Wrong password | Refused with a clear message; no session created; password field not echoed anywhere |  | Not Run |  |  |
| LGN-SALESEXEC-03 | Unknown e-mail | — | Enter an e-mail that does not exist and any password; click Sign in | nobody@example.com | Refused with the same generic message as a wrong password (no account enumeration) |  | Not Run |  |  |
| LGN-SALESEXEC-04 | Empty fields | — | Leave both fields empty; click Sign in | — | Sign in blocked; required-field messages shown |  | Not Run |  |  |
| LGN-SALESEXEC-05 | Loading state | — | Enter valid credentials; click Sign in once and watch the button | Valid credentials | Button shows a loading state and cannot be clicked twice |  | Not Run |  |  |
| LGN-SALESEXEC-06 | Name and role shown | Signed in | Look at the top-right profile area | — | Shows the display name and the role "Telecaller (sales executive)" |  | Not Run |  |  |
| LGN-SALESEXEC-07 | Session survives refresh | Signed in | Press F5 on any screen | — | Still signed in on the same screen |  | Not Run |  |  |
| LGN-SALESEXEC-08 | Logout | Signed in | Profile menu → Sign out | — | Returns to the login page |  | Not Run |  |  |
| LGN-SALESEXEC-09 | Back button after logout | Just signed out | Press the browser Back button | — | No data screen is shown; login page appears again |  | Not Run |  |  |
| LGN-SALESEXEC-10 | Direct URL after logout | Signed out | Type a screen address such as /leads | — | Redirected to the login page |  | Not Run |  |  |
| LGN-SALESEXEC-11 | Session expiry | Signed in | Leave the tab idle past the token lifetime (about 1 hour) and click a menu item | — | Session refreshes silently or the user is asked to sign in again; no data error |  | Not Run |  |  |
| LGN-SALESEXEC-12 | Access after a permission change | Owner can edit roles (step-up MFA on) | Owner removes one screen permission from this role; this user refreshes | — | The screen disappears from the sidebar and its address shows "You do not have permission" |  | Not Run |  | Blocked while step-up MFA is off: role changes are refused by design |

## Loan operations

Role: `ROLE-LOAN-OPS`. Test login: loanops@qloax.com.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| LGN-LOANOPS-01 | Valid login | Account active | Open the app; enter the e-mail and password; click Sign in | Valid credentials | Signs in; lands on: Home dashboard for a customer tenant; sidebar shows only the screens in document 02 for this role; top bar shows the user name and role | Tester signed in; GET /v1/me returned Qloax Loan Operations with role ROLE-LOAN-OPS | Pass | Browser run 10 Dec 2026 |  |
| LGN-LOANOPS-02 | Wrong password | — | Enter the e-mail and a wrong password; click Sign in | Wrong password | Refused with a clear message; no session created; password field not echoed anywhere |  | Not Run |  |  |
| LGN-LOANOPS-03 | Unknown e-mail | — | Enter an e-mail that does not exist and any password; click Sign in | nobody@example.com | Refused with the same generic message as a wrong password (no account enumeration) |  | Not Run |  |  |
| LGN-LOANOPS-04 | Empty fields | — | Leave both fields empty; click Sign in | — | Sign in blocked; required-field messages shown |  | Not Run |  |  |
| LGN-LOANOPS-05 | Loading state | — | Enter valid credentials; click Sign in once and watch the button | Valid credentials | Button shows a loading state and cannot be clicked twice |  | Not Run |  |  |
| LGN-LOANOPS-06 | Name and role shown | Signed in | Look at the top-right profile area | — | Shows the display name and the role "Loan operations" |  | Not Run |  |  |
| LGN-LOANOPS-07 | Session survives refresh | Signed in | Press F5 on any screen | — | Still signed in on the same screen |  | Not Run |  |  |
| LGN-LOANOPS-08 | Logout | Signed in | Profile menu → Sign out | — | Returns to the login page |  | Not Run |  |  |
| LGN-LOANOPS-09 | Back button after logout | Just signed out | Press the browser Back button | — | No data screen is shown; login page appears again |  | Not Run |  |  |
| LGN-LOANOPS-10 | Direct URL after logout | Signed out | Type a screen address such as /leads | — | Redirected to the login page |  | Not Run |  |  |
| LGN-LOANOPS-11 | Session expiry | Signed in | Leave the tab idle past the token lifetime (about 1 hour) and click a menu item | — | Session refreshes silently or the user is asked to sign in again; no data error |  | Not Run |  |  |
| LGN-LOANOPS-12 | Access after a permission change | Owner can edit roles (step-up MFA on) | Owner removes one screen permission from this role; this user refreshes | — | The screen disappears from the sidebar and its address shows "You do not have permission" |  | Not Run |  | Blocked while step-up MFA is off: role changes are refused by design |

## Compliance officer

Role: `ROLE-COMPLIANCE`. Test login: compliance@qloax.com.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| LGN-COMPLIANCE-01 | Valid login | Account active | Open the app; enter the e-mail and password; click Sign in | Valid credentials | Signs in; lands on: Home dashboard for a customer tenant; sidebar shows only the screens in document 02 for this role; top bar shows the user name and role | Tester signed in; GET /v1/me returned Qloax Compliance Officer with role ROLE-COMPLIANCE | Pass | Browser run 10 Dec 2026 |  |
| LGN-COMPLIANCE-02 | Wrong password | — | Enter the e-mail and a wrong password; click Sign in | Wrong password | Refused with a clear message; no session created; password field not echoed anywhere |  | Not Run |  |  |
| LGN-COMPLIANCE-03 | Unknown e-mail | — | Enter an e-mail that does not exist and any password; click Sign in | nobody@example.com | Refused with the same generic message as a wrong password (no account enumeration) |  | Not Run |  |  |
| LGN-COMPLIANCE-04 | Empty fields | — | Leave both fields empty; click Sign in | — | Sign in blocked; required-field messages shown |  | Not Run |  |  |
| LGN-COMPLIANCE-05 | Loading state | — | Enter valid credentials; click Sign in once and watch the button | Valid credentials | Button shows a loading state and cannot be clicked twice |  | Not Run |  |  |
| LGN-COMPLIANCE-06 | Name and role shown | Signed in | Look at the top-right profile area | — | Shows the display name and the role "Compliance officer" |  | Not Run |  |  |
| LGN-COMPLIANCE-07 | Session survives refresh | Signed in | Press F5 on any screen | — | Still signed in on the same screen |  | Not Run |  |  |
| LGN-COMPLIANCE-08 | Logout | Signed in | Profile menu → Sign out | — | Returns to the login page |  | Not Run |  |  |
| LGN-COMPLIANCE-09 | Back button after logout | Just signed out | Press the browser Back button | — | No data screen is shown; login page appears again |  | Not Run |  |  |
| LGN-COMPLIANCE-10 | Direct URL after logout | Signed out | Type a screen address such as /leads | — | Redirected to the login page |  | Not Run |  |  |
| LGN-COMPLIANCE-11 | Session expiry | Signed in | Leave the tab idle past the token lifetime (about 1 hour) and click a menu item | — | Session refreshes silently or the user is asked to sign in again; no data error |  | Not Run |  |  |
| LGN-COMPLIANCE-12 | Access after a permission change | Owner can edit roles (step-up MFA on) | Owner removes one screen permission from this role; this user refreshes | — | The screen disappears from the sidebar and its address shows "You do not have permission" |  | Not Run |  | Blocked while step-up MFA is off: role changes are refused by design |

## Lender policy manager

Role: `ROLE-POLICY-MGR`. Test login: Qloax Lender Policy Manager.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| LGN-POLICYMGR-01 | Valid login | Account active | Open the app; enter the e-mail and password; click Sign in | Valid credentials | Signs in; lands on: Home dashboard for a customer tenant; sidebar shows only the screens in document 02 for this role; top bar shows the user name and role | No login available to the tester (a "Lender Policy Manager" user exists in the tenant) | Blocked | Browser run 10 Dec 2026 |  |
| LGN-POLICYMGR-02 | Wrong password | — | Enter the e-mail and a wrong password; click Sign in | Wrong password | Refused with a clear message; no session created; password field not echoed anywhere | No login available to the tester (a "Lender Policy Manager" user exists in the tenant) | Blocked | Browser run 10 Dec 2026 |  |
| LGN-POLICYMGR-03 | Unknown e-mail | — | Enter an e-mail that does not exist and any password; click Sign in | nobody@example.com | Refused with the same generic message as a wrong password (no account enumeration) | No login available to the tester (a "Lender Policy Manager" user exists in the tenant) | Blocked | Browser run 10 Dec 2026 |  |
| LGN-POLICYMGR-04 | Empty fields | — | Leave both fields empty; click Sign in | — | Sign in blocked; required-field messages shown | No login available to the tester (a "Lender Policy Manager" user exists in the tenant) | Blocked | Browser run 10 Dec 2026 |  |
| LGN-POLICYMGR-05 | Loading state | — | Enter valid credentials; click Sign in once and watch the button | Valid credentials | Button shows a loading state and cannot be clicked twice | No login available to the tester (a "Lender Policy Manager" user exists in the tenant) | Blocked | Browser run 10 Dec 2026 |  |
| LGN-POLICYMGR-06 | Name and role shown | Signed in | Look at the top-right profile area | — | Shows the display name and the role "Lender policy manager" | No login available to the tester (a "Lender Policy Manager" user exists in the tenant) | Blocked | Browser run 10 Dec 2026 |  |
| LGN-POLICYMGR-07 | Session survives refresh | Signed in | Press F5 on any screen | — | Still signed in on the same screen | No login available to the tester (a "Lender Policy Manager" user exists in the tenant) | Blocked | Browser run 10 Dec 2026 |  |
| LGN-POLICYMGR-08 | Logout | Signed in | Profile menu → Sign out | — | Returns to the login page | No login available to the tester (a "Lender Policy Manager" user exists in the tenant) | Blocked | Browser run 10 Dec 2026 |  |
| LGN-POLICYMGR-09 | Back button after logout | Just signed out | Press the browser Back button | — | No data screen is shown; login page appears again | No login available to the tester (a "Lender Policy Manager" user exists in the tenant) | Blocked | Browser run 10 Dec 2026 |  |
| LGN-POLICYMGR-10 | Direct URL after logout | Signed out | Type a screen address such as /leads | — | Redirected to the login page | No login available to the tester (a "Lender Policy Manager" user exists in the tenant) | Blocked | Browser run 10 Dec 2026 |  |
| LGN-POLICYMGR-11 | Session expiry | Signed in | Leave the tab idle past the token lifetime (about 1 hour) and click a menu item | — | Session refreshes silently or the user is asked to sign in again; no data error | No login available to the tester (a "Lender Policy Manager" user exists in the tenant) | Blocked | Browser run 10 Dec 2026 |  |
| LGN-POLICYMGR-12 | Access after a permission change | Owner can edit roles (step-up MFA on) | Owner removes one screen permission from this role; this user refreshes | — | The screen disappears from the sidebar and its address shows "You do not have permission" | No login available to the tester (a "Lender Policy Manager" user exists in the tenant) | Blocked | Browser run 10 Dec 2026 | Blocked while step-up MFA is off: role changes are refused by design |

## Finance executive

Role: `ROLE-FINANCE-EXEC`. Test login: Qloax Finance Executive.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| LGN-FINANCEEXEC-01 | Valid login | Account active | Open the app; enter the e-mail and password; click Sign in | Valid credentials | Signs in; lands on: Home dashboard for a customer tenant; sidebar shows only the screens in document 02 for this role; top bar shows the user name and role | Tester signed in; GET /v1/me returned Qloax Finance Executive with role ROLE-FINANCE-EXEC | Pass | Browser run 10 Dec 2026 |  |
| LGN-FINANCEEXEC-02 | Wrong password | — | Enter the e-mail and a wrong password; click Sign in | Wrong password | Refused with a clear message; no session created; password field not echoed anywhere |  | Not Run |  |  |
| LGN-FINANCEEXEC-03 | Unknown e-mail | — | Enter an e-mail that does not exist and any password; click Sign in | nobody@example.com | Refused with the same generic message as a wrong password (no account enumeration) |  | Not Run |  |  |
| LGN-FINANCEEXEC-04 | Empty fields | — | Leave both fields empty; click Sign in | — | Sign in blocked; required-field messages shown |  | Not Run |  |  |
| LGN-FINANCEEXEC-05 | Loading state | — | Enter valid credentials; click Sign in once and watch the button | Valid credentials | Button shows a loading state and cannot be clicked twice |  | Not Run |  |  |
| LGN-FINANCEEXEC-06 | Name and role shown | Signed in | Look at the top-right profile area | — | Shows the display name and the role "Finance executive" |  | Not Run |  |  |
| LGN-FINANCEEXEC-07 | Session survives refresh | Signed in | Press F5 on any screen | — | Still signed in on the same screen |  | Not Run |  |  |
| LGN-FINANCEEXEC-08 | Logout | Signed in | Profile menu → Sign out | — | Returns to the login page |  | Not Run |  |  |
| LGN-FINANCEEXEC-09 | Back button after logout | Just signed out | Press the browser Back button | — | No data screen is shown; login page appears again |  | Not Run |  |  |
| LGN-FINANCEEXEC-10 | Direct URL after logout | Signed out | Type a screen address such as /leads | — | Redirected to the login page |  | Not Run |  |  |
| LGN-FINANCEEXEC-11 | Session expiry | Signed in | Leave the tab idle past the token lifetime (about 1 hour) and click a menu item | — | Session refreshes silently or the user is asked to sign in again; no data error |  | Not Run |  |  |
| LGN-FINANCEEXEC-12 | Access after a permission change | Owner can edit roles (step-up MFA on) | Owner removes one screen permission from this role; this user refreshes | — | The screen disappears from the sidebar and its address shows "You do not have permission" |  | Not Run |  | Blocked while step-up MFA is off: role changes are refused by design |

## Platform super admin

Role: `ROLE-PLATFORM-SUPERADMIN`. Test login: superadmin@qloax.com.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| LGN-PLATFORMSUPERADMIN-01 | Valid login | Account active | Open the app; enter the e-mail and password; click Sign in | Valid credentials | Signs in; lands on: Platform home with "Platform realm · Zero business data" and only the platform console; top bar shows the user name and role | Tester signed in; GET /v1/me returned Qloax Super Admin with role ROLE-PLATFORM-SUPERADMIN | Pass | Browser run 10 Dec 2026 |  |
| LGN-PLATFORMSUPERADMIN-02 | Wrong password | — | Enter the e-mail and a wrong password; click Sign in | Wrong password | Refused with a clear message; no session created; password field not echoed anywhere |  | Not Run |  |  |
| LGN-PLATFORMSUPERADMIN-03 | Unknown e-mail | — | Enter an e-mail that does not exist and any password; click Sign in | nobody@example.com | Refused with the same generic message as a wrong password (no account enumeration) |  | Not Run |  |  |
| LGN-PLATFORMSUPERADMIN-04 | Empty fields | — | Leave both fields empty; click Sign in | — | Sign in blocked; required-field messages shown |  | Not Run |  |  |
| LGN-PLATFORMSUPERADMIN-05 | Loading state | — | Enter valid credentials; click Sign in once and watch the button | Valid credentials | Button shows a loading state and cannot be clicked twice |  | Not Run |  |  |
| LGN-PLATFORMSUPERADMIN-06 | Name and role shown | Signed in | Look at the top-right profile area | — | Shows the display name and the role "Platform super admin" |  | Not Run |  |  |
| LGN-PLATFORMSUPERADMIN-07 | Session survives refresh | Signed in | Press F5 on any screen | — | Still signed in on the same screen |  | Not Run |  |  |
| LGN-PLATFORMSUPERADMIN-08 | Logout | Signed in | Profile menu → Sign out | — | Returns to the login page |  | Not Run |  |  |
| LGN-PLATFORMSUPERADMIN-09 | Back button after logout | Just signed out | Press the browser Back button | — | No data screen is shown; login page appears again |  | Not Run |  |  |
| LGN-PLATFORMSUPERADMIN-10 | Direct URL after logout | Signed out | Type a screen address such as /leads | — | Redirected to the login page |  | Not Run |  |  |
| LGN-PLATFORMSUPERADMIN-11 | Session expiry | Signed in | Leave the tab idle past the token lifetime (about 1 hour) and click a menu item | — | Session refreshes silently or the user is asked to sign in again; no data error |  | Not Run |  |  |
| LGN-PLATFORMSUPERADMIN-12 | Access after a permission change | Owner can edit roles (step-up MFA on) | Owner removes one screen permission from this role; this user refreshes | — | The screen disappears from the sidebar and its address shows "You do not have permission" |  | Not Run |  | Blocked while step-up MFA is off: role changes are refused by design |

## Platform support (Blocked: no login provisioned)

Role: `ROLE-PLATFORM-SUPPORT`. Test login: none provisioned.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| LGN-PLATFORMSUPPORT-01 | Valid login | Account active | Open the app; enter the e-mail and password; click Sign in | Valid credentials | Signs in; lands on: Platform home with "Platform realm · Zero business data" and only the platform console; top bar shows the user name and role | No Platform support login provisioned | Blocked | Browser run 10 Dec 2026 |  |
| LGN-PLATFORMSUPPORT-02 | Wrong password | — | Enter the e-mail and a wrong password; click Sign in | Wrong password | Refused with a clear message; no session created; password field not echoed anywhere | No Platform support login provisioned | Blocked | Browser run 10 Dec 2026 |  |
| LGN-PLATFORMSUPPORT-03 | Unknown e-mail | — | Enter an e-mail that does not exist and any password; click Sign in | nobody@example.com | Refused with the same generic message as a wrong password (no account enumeration) | No Platform support login provisioned | Blocked | Browser run 10 Dec 2026 |  |
| LGN-PLATFORMSUPPORT-04 | Empty fields | — | Leave both fields empty; click Sign in | — | Sign in blocked; required-field messages shown | No Platform support login provisioned | Blocked | Browser run 10 Dec 2026 |  |
| LGN-PLATFORMSUPPORT-05 | Loading state | — | Enter valid credentials; click Sign in once and watch the button | Valid credentials | Button shows a loading state and cannot be clicked twice | No Platform support login provisioned | Blocked | Browser run 10 Dec 2026 |  |
| LGN-PLATFORMSUPPORT-06 | Name and role shown | Signed in | Look at the top-right profile area | — | Shows the display name and the role "Platform support" | No Platform support login provisioned | Blocked | Browser run 10 Dec 2026 |  |
| LGN-PLATFORMSUPPORT-07 | Session survives refresh | Signed in | Press F5 on any screen | — | Still signed in on the same screen | No Platform support login provisioned | Blocked | Browser run 10 Dec 2026 |  |
| LGN-PLATFORMSUPPORT-08 | Logout | Signed in | Profile menu → Sign out | — | Returns to the login page | No Platform support login provisioned | Blocked | Browser run 10 Dec 2026 |  |
| LGN-PLATFORMSUPPORT-09 | Back button after logout | Just signed out | Press the browser Back button | — | No data screen is shown; login page appears again | No Platform support login provisioned | Blocked | Browser run 10 Dec 2026 |  |
| LGN-PLATFORMSUPPORT-10 | Direct URL after logout | Signed out | Type a screen address such as /leads | — | Redirected to the login page | No Platform support login provisioned | Blocked | Browser run 10 Dec 2026 |  |
| LGN-PLATFORMSUPPORT-11 | Session expiry | Signed in | Leave the tab idle past the token lifetime (about 1 hour) and click a menu item | — | Session refreshes silently or the user is asked to sign in again; no data error | No Platform support login provisioned | Blocked | Browser run 10 Dec 2026 |  |
| LGN-PLATFORMSUPPORT-12 | Access after a permission change | Owner can edit roles (step-up MFA on) | Owner removes one screen permission from this role; this user refreshes | — | The screen disappears from the sidebar and its address shows "You do not have permission" | No Platform support login provisioned | Blocked | Browser run 10 Dec 2026 | Blocked while step-up MFA is off: role changes are refused by design |

## Connector (sub-agent DSA) portal login

Role: `CONNECTOR`. Test login: QA Partner One.

| Test Case ID | Scenario | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Status | Evidence | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| LGN-CONNECTOR-01 | Valid login | Account active | Open the app; enter the e-mail and password; click Sign in | Valid credentials | Signs in; lands on: Connector portal home; staff screens absent; top bar shows the user name and role |  | Not Run |  |  |
| LGN-CONNECTOR-02 | Wrong password | — | Enter the e-mail and a wrong password; click Sign in | Wrong password | Refused with a clear message; no session created; password field not echoed anywhere |  | Not Run |  |  |
| LGN-CONNECTOR-03 | Unknown e-mail | — | Enter an e-mail that does not exist and any password; click Sign in | nobody@example.com | Refused with the same generic message as a wrong password (no account enumeration) |  | Not Run |  |  |
| LGN-CONNECTOR-04 | Empty fields | — | Leave both fields empty; click Sign in | — | Sign in blocked; required-field messages shown |  | Not Run |  |  |
| LGN-CONNECTOR-05 | Loading state | — | Enter valid credentials; click Sign in once and watch the button | Valid credentials | Button shows a loading state and cannot be clicked twice |  | Not Run |  |  |
| LGN-CONNECTOR-06 | Name and role shown | Signed in | Look at the top-right profile area | — | Shows the display name and the role "Connector (sub-agent DSA) portal login" |  | Not Run |  |  |
| LGN-CONNECTOR-07 | Session survives refresh | Signed in | Press F5 on any screen | — | Still signed in on the same screen |  | Not Run |  |  |
| LGN-CONNECTOR-08 | Logout | Signed in | Profile menu → Sign out | — | Returns to the login page |  | Not Run |  |  |
| LGN-CONNECTOR-09 | Back button after logout | Just signed out | Press the browser Back button | — | No data screen is shown; login page appears again |  | Not Run |  |  |
| LGN-CONNECTOR-10 | Direct URL after logout | Signed out | Type a screen address such as /leads | — | Redirected to the login page |  | Not Run |  |  |
| LGN-CONNECTOR-11 | Session expiry | Signed in | Leave the tab idle past the token lifetime (about 1 hour) and click a menu item | — | Session refreshes silently or the user is asked to sign in again; no data error |  | Not Run |  |  |
| LGN-CONNECTOR-12 | Access after a permission change | Owner can edit roles (step-up MFA on) | Owner removes one screen permission from this role; this user refreshes | — | The screen disappears from the sidebar and its address shows "You do not have permission" |  | Not Run |  | Blocked while step-up MFA is off: role changes are refused by design |
