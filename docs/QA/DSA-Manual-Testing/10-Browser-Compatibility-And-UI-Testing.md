# 10 — Browser Compatibility and UI Testing

## Browser matrix

| ID | Browser | Scenario | Expected | Actual Result | Status |
| --- | --- | --- | --- | --- | --- |
| BRW-101 | Chrome (latest) | Login and home | Loads; layout intact |  | Not Run |
| BRW-102 | Chrome (latest) | Leads list and new-lead form | Form usable; validation shown |  | Not Run |
| BRW-103 | Chrome (latest) | Document upload | File picker works; progress shown |  | Not Run |
| BRW-104 | Chrome (latest) | Audit screen and export | Download works |  | Not Run |
| BRW-105 | Chrome (latest) | Sign out | Session ends |  | Not Run |
| BRW-201 | Edge (latest) | Login and home | Loads; layout intact |  | Not Run |
| BRW-202 | Edge (latest) | Leads list and new-lead form | Form usable; validation shown |  | Not Run |
| BRW-203 | Edge (latest) | Document upload | File picker works; progress shown |  | Not Run |
| BRW-204 | Edge (latest) | Audit screen and export | Download works |  | Not Run |
| BRW-205 | Edge (latest) | Sign out | Session ends |  | Not Run |
| BRW-301 | Firefox (latest) | Login and home | Loads; layout intact |  | Not Run |
| BRW-302 | Firefox (latest) | Leads list and new-lead form | Form usable; validation shown |  | Not Run |
| BRW-303 | Firefox (latest) | Document upload | File picker works; progress shown |  | Not Run |
| BRW-304 | Firefox (latest) | Audit screen and export | Download works |  | Not Run |
| BRW-305 | Firefox (latest) | Sign out | Session ends |  | Not Run |
| BRW-401 | Safari (latest, macOS) | Login and home | Loads; layout intact |  | Not Run |
| BRW-402 | Safari (latest, macOS) | Leads list and new-lead form | Form usable; validation shown |  | Not Run |
| BRW-403 | Safari (latest, macOS) | Document upload | File picker works; progress shown |  | Not Run |
| BRW-404 | Safari (latest, macOS) | Audit screen and export | Download works |  | Not Run |
| BRW-405 | Safari (latest, macOS) | Sign out | Session ends |  | Not Run |
| BRW-501 | Chrome Android | Login and home | Loads; layout intact |  | Not Run |
| BRW-502 | Chrome Android | Leads list and new-lead form | Form usable; validation shown |  | Not Run |
| BRW-503 | Chrome Android | Document upload | File picker works; progress shown |  | Not Run |
| BRW-504 | Chrome Android | Audit screen and export | Download works |  | Not Run |
| BRW-505 | Chrome Android | Sign out | Session ends |  | Not Run |
| BRW-601 | Safari iOS | Login and home | Loads; layout intact |  | Not Run |
| BRW-602 | Safari iOS | Leads list and new-lead form | Form usable; validation shown |  | Not Run |
| BRW-603 | Safari iOS | Document upload | File picker works; progress shown |  | Not Run |
| BRW-604 | Safari iOS | Audit screen and export | Download works |  | Not Run |
| BRW-605 | Safari iOS | Sign out | Session ends |  | Not Run |

## UI checks

| ID | Check | Expected | Actual Result | Status |
| --- | --- | --- | --- | --- |
| UI-01 | 1440×900 desktop | No horizontal scroll; tables fit or scroll inside their card |  | Not Run |
| UI-02 | 1280×720 laptop | Sidebar and content both readable |  | Not Run |
| UI-03 | 768×1024 tablet | Sidebar collapses to a menu button |  | Not Run |
| UI-04 | 390×844 phone | Forms single-column; buttons reachable |  | Not Run |
| UI-05 | Browser zoom 200% | No overlapping text; all actions reachable |  | Not Run |
| UI-06 | Keyboard only | Tab order logical; focus visible; dialogs trap focus; Esc closes |  | Not Run |
| UI-07 | Screen reader labels | Buttons and fields have names |  | Not Run |
| UI-08 | Loading states | Skeleton or spinner; no layout jump |  | Not Run |
| UI-09 | Empty states | Explains what to do next |  | Not Run |
| UI-10 | Long values | Long names and e-mails truncate with tooltip |  | Not Run |
| UI-11 | Toasts | Success and error messages appear and clear |  | Not Run |
| UI-12 | Dates and money | Dates in IST display format; amounts ₹ with 2 decimals |  | Not Run |
| UI-13 | Console clean | No red errors in DevTools on any main screen |  | Not Run |
| UI-14 | Brand | Qfinx name and logo consistent; no placeholder text |  | Not Run |
