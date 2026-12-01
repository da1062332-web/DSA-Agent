# Document storage and intelligence: setup (P4-07)

Owner: Prathamesh (integrations, messaging and documents lane). Migration **0134 is not applied to hosted**. No S3 bucket, ClamAV host, text-reading
provider key or DigiLocker partner account exists for this project yet, so the Google Cloud Vision format in
`apps/api/src/modules/integrations/providers/google-vision-ocr.ts` and the DigiLocker format in `providers/digilocker-adapter.ts` were read from the
vendors' public documentation and **not run against an account**. Each file lists what to confirm. Everything vendor-specific is in those files, so
another reader (a KYC vendor's OCR, AWS Textract) is a new file like `google-vision-ocr.ts`, not a rewrite.

## What the API now refuses to start without (production only)

The API (and the worker, which loads the same configuration) refuses to start in production unless:

| Setting                                                                            | Rule                                                                                          |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `DOCUMENT_STORE`                                                                   | must be `s3` (files on local disk are lost on a redeploy and are not shared by the instances) |
| `DOCUMENT_S3_ENDPOINT`, `..._BUCKET`, `..._ACCESS_KEY_ID`, `..._SECRET_ACCESS_KEY` | all set (the earlier rule when the store is `s3`)                                             |
| `CLAMAV_ADDRESS`                                                                   | must be set (`host` or `host:port`, default port 3310): every upload is scanned by clamd      |
| `ALLOW_INSECURE_UPLOADS`                                                           | must not be set: it lets a file through on its signature alone                                |
| clamd answers `PING` when it starts                                                | the API checks once at boot (5 seconds) and exits with one sentence if it does not            |

The messages name the setting and never print a value. Development and test are unchanged: local disk and the signature check still work there.
`render.yaml` already sets `DOCUMENT_STORE=s3` and lists the bucket and `CLAMAV_ADDRESS`; the bucket keys and the scanner address are still to be
filled in on Render.

## Scanning

Every upload goes to a quarantine store first and is scanned by clamd; only a clean file is copied to the store that serves files. A file is
`QUARANTINED` when it is held for a reason other than malware (for example its bytes do not match its declared type) and **`INFECTED`** (new) when a
scanner found something. Only a `CLEAN` version is ever served, shared, reviewed, read by machine or put in a lender package.

**Scan again** (`POST /v1/document-versions/{id}/rescan`, permission `document.upload`, `Idempotency-Key`; the screen has a button):

- a clean file that is now found infected stops being served at once, loses what was read from it, and its checklist item goes back to REJECTED so
  the file is asked for again;
- a held file that passes becomes usable again: its bytes are copied to the store that serves files and the version takes the new key. This is a
  decision of the person who pressed the button and is in the audit trail with both states (`document.rescanned`);
- a scanner that does not answer changes nothing (503).

## Reading a PAN card or a bank statement

`POST /v1/document-versions/{id}/extraction` (permission `document.upload`, `Idempotency-Key`) has the text of a **clean PAN card or bank statement**
read by the tenant's text-reading provider, and keeps **only a fixed list of masked fields**:

| Document       | Kept                                                       | Never kept (whatever the text holds)                                      |
| -------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------- |
| PAN card       | the PAN as `ABCDE****F`, the holder's name                 | the full PAN, the date of birth, the father's name                        |
| Bank statement | the bank's name, the holder's name, the period (two dates) | the account number, the IFSC, a UTR, a balance, a transaction (ADR-4D-10) |

The text itself is never stored, logged, audited or returned. A file where nothing is found stores nothing (422). A provider that does not answer, or
is busy, leaves the version as it was (503 or 429). The database refuses anything else as well (migration 0134: no 9-digit run, no PAN-shaped or
Aadhaar-shaped text). A new clean PAN card or bank statement is also read **automatically** by a `DOCUMENT_EXTRACT` job when the tenant has a
connection; a tenant without one is skipped quietly.

**Set up:** Integrations screen: provider `GOOGLE_VISION`, capability `STORAGE.DOC_OCR`, environment `SANDBOX` or `PRODUCTION`, the credential
reference `vault://tenants/<tenant_id>/<environment>/vision/credentials` with the field `apiKey`, and configuration `{}` (optional: `apiEndpoint`,
https only; `timeoutMs`). The key goes in a header, never in a URL. There is no production vault yet (OD-INT-001): the registry refuses the
development vault and any simulated provider in production, so **real reading cannot run in production until a production vault exists**.

## Aadhaar cards

A full Aadhaar number is never stored, logged, returned, read by machine, or sent to a vendor. For a document of type `AADHAAR_MASKED`:

1. Only a **JPEG or PNG** is accepted. A PDF is refused when the upload is asked for (422, `AADHAAR_PDF_NOT_ACCEPTED`), because painting a box over a
   PDF leaves the text underneath.
2. The picture is read by a **local** OCR engine (`tesseract.js` with its English data packaged in `@tesseract.js-data/eng`; no network and no
   vendor). Every run of 10 or more digits on a line is painted out **except its last 4 digits** (a 12-digit number loses its first 8, a 16-digit
   virtual ID its first 12). Digits are found by layout, so a digit the engine misreads is still covered. Every QR code is painted out too. Metadata
   (EXIF, which can hold a location) is dropped by the re-encoding.
3. The result is **read again**; if a long number is still readable, or a word with digits still sits where a box was painted, or a QR code is still
   found, the picture is refused. A mask position is never guessed.
4. Only the covered picture is stored: it goes to quarantine and on like any upload, and the upload's declared hash and size become those of the
   covered picture. The original bytes are never written to a store, a temporary file, a log or the audit trail.
5. The original is scanned for malware in memory first. A file that fails the scan is refused outright and kept nowhere, because a held copy would be
   unmasked.
6. If the number cannot be found with confidence (a blurred, rotated or cropped photo, or a card with no number), the upload is refused with
   `422 VALIDATION_ERROR` whose first detail is `{ field: "file", issue: "AADHAAR_MASKING_FAILED", meta: { reason } }` and **nothing is stored**; the
   same link takes a better photo. A card that already shows `XXXX XXXX` and four digits, read exactly, is accepted.

Known limits: a photo has to be upright and readable by the engine (it does not rotate or deskew); a very large picture (over 20 megapixels) is
refused; the first request after a restart takes a second longer while the engine starts.

The covering is one function (`coverAadhaarUpload`, `origination/document-sharing/aadhaar-upload.ts`) used by **both** upload paths: the staff and
partner upload intents, and the customer upload links of the document-sharing module (a checklist item of type `AADHAAR_MASKED`, or the ids
`chk_aadhaar_card` / `chk_aadhaar` the public form has always used). The customer upload route itself is still closed by the 2026-11-04 containment
(it answers 503); when it is reopened, an Aadhaar card sent through it is covered like any other.

## What is not built

- The customer's redirect to DigiLocker and its callback page (see the DigiLocker section).
- Reading of any document other than a PAN card and a bank statement, and of any field outside the fixed list.
- A PDF Aadhaar card (refused, see above).
