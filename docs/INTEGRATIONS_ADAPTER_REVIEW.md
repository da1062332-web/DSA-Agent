# Integrations adapter review (lane close-out)

Reviewer: Prathamesh (the integrations lane reviews every adapter another lane writes in `modules/integrations`). Done 2026-12-02 on branch `pk`.
Nothing in this document was run against a real vendor: no vendor account, sandbox or document exists for any of them yet.

## What was reviewed, and what is not in the repository

| File                                                                                                                          | Written by                                    | Reviewed                                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `providers/mock-banking-adapter.ts`, `bank-analysis-port.ts`                                                                  | Vaibhav (P4-15, bank-statement analysis)      | Yes, in full. Findings below.                                                                                                                                                                                      |
| `inbound-webhooks.ts` (the generic signed webhook, API-INT-006)                                                               | Bhushan (with Dev 1)                          | Yes, in full. Findings below; one fix made here (it is in my lane).                                                                                                                                                |
| `vault-port.ts`, `adapter.ts`, `integration-registry.ts`                                                                      | the first integrations author, then this lane | Yes. Messages fixed (below).                                                                                                                                                                                       |
| The telephony adapters of P4-02 and P4-14                                                                                     | Bhushan                                       | **Not in the repository.** Only the category `TELEPHONY` is registered (`integrations.ts`); the migrations 0115 to 0117 are not here either. Nothing to review yet: use the checklist at the end when they arrive. |
| This lane's own adapters (Twilio SMS and WhatsApp, Resend, Karza, bureau, Google Vision, DigiLocker, lender REST, fraud REST) | Prathamesh                                    | Swept by the new `integration-guard-sweep.spec.ts` and read once more for the same six rules.                                                                                                                      |

## The six rules, applied to every adapter

| Adapter                   | No secret in a URL, log or error                           | A timeout             | Attempts                                                                                    | A failure is never a success | No identifier, body or secret in a log | Simulated one refused in production    |
| ------------------------- | ---------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------- | ---------------------------- | -------------------------------------- | -------------------------------------- |
| Twilio (SMS, WhatsApp)    | Yes (basic auth header)                                    | Yes (config, clamped) | One. "Surely refused" and "may have been sent" are told apart, and a send is never repeated | Yes (**fixed**, see below)   | Yes                                    | n/a (real)                             |
| Resend (email)            | Yes (bearer header)                                        | Yes                   | One, with a stable idempotency key                                                          | Yes                          | Yes                                    | n/a                                    |
| Karza (PAN, GST, bank)    | Yes (`x-karza-key` header)                                 | Yes                   | A lookup once more on a gateway error; the bank check (it moves Rs 1) once                  | Yes                          | Yes (masked identifiers only)          | n/a                                    |
| Bureau (CRIF placeholder) | Yes (`x-api-key` header)                                   | Yes                   | One (a pull costs money); the caller decides                                                | Yes                          | Yes (summary only)                     | n/a                                    |
| Google Vision (OCR)       | Yes (`x-goog-api-key` header)                              | Yes                   | A read, up to two                                                                           | Yes                          | Yes                                    | n/a                                    |
| DigiLocker                | Yes (the customer's token is a header and is never stored) | Yes                   | One read                                                                                    | Yes                          | Yes                                    | n/a                                    |
| Lender REST (P4-11)       | Yes (bearer header)                                        | Yes                   | One per call; the job queue repeats a push (3 attempts) with the same key                   | Yes                          | Yes                                    | n/a                                    |
| Fraud REST (P4-16)        | Yes (bearer header)                                        | Yes                   | One per call; a retry job (3 attempts)                                                      | Yes                          | Yes                                    | n/a                                    |
| `MOCK` (simulated)        | n/a                                                        | n/a                   | n/a                                                                                         | n/a                          | Yes (**fixed**: it echoed its input)   | Yes, by the registry                   |
| `MOCK_BANKING` (P4-15)    | n/a (no network)                                           | n/a                   | n/a                                                                                         | Yes                          | Yes                                    | Yes, by the registry **and** by itself |

Every real adapter also refuses to follow a redirect (a credential must not follow one to another host). The sweep test proves, for each real adapter
and each capability it serves, that a vendor that answers 500 with a body repeating the request produces no value from the request or from the vendor in
the result, and never a success.

## Findings by owner

### Vaibhav (P4-15 bank-statement analysis)

1. **A bank report is kept twice, and the copy in the webhook table is raw.** The generic inbound webhook stores the payload it receives in
   `inbound_webhook.payload`. For bank analysis that payload holds the **full account number** and the **vendor's report file as base64** (up to about 10 MB).
   The adapter then keeps only the last four digits and stores the report as a scanned document, which is right; but the raw copy stays in the table, and
   the rules say bank details are not stored in the MVP. **I could not fix this in my lane without breaking your mapper**, because `toAnalysisOutcome` reads
   `report.accountNumber` (a regex of 9 to 18 digits) and `reportPdf` from the stored payload. What I did instead: the receiver now stores every other
   provider's payload masked, and keeps one named list, `RAW_PAYLOAD_PROVIDERS = ['MOCK_BANKING']` in `inbound-webhooks.ts`, pinned by `TEST-INT-WHK-02`.
   **Your fix:** map the result when the webhook arrives, inside the same transaction, and store only the outcome (last four digits, the summary and the
   report document); then the list becomes empty and the test is changed to expect that. The same applies to the real vendor's adapter when it is written.
2. **There is no real bank-analysis adapter.** The descriptor `BANKING.ANALYSE` names only `MOCK_BANKING`, which is refused in production and for any
   PRODUCTION connection, so the feature cannot run in production until a vendor is chosen and its adapter written (the plan's open decision).
3. **Do not copy the validation branch of `normalizeExternalError` into a real adapter.** It used to put the thrown error's own text into the message
   (vendor or network text). It is now a fixed sentence. A real adapter should also classify by HTTP status, as the lane's adapters do, not by the words of
   an error message.
4. Fine: the adapter declares itself `simulated` and also refuses by itself in production; it supports only the sandbox environment; it never echoes its
   input; an answer it cannot read is a permanent failure, never a summary; the report goes through the document scanner; no logging.

### Bhushan (generic webhook receiver, P4-02 and P4-14)

1. **Fine:** the signature is `v1=HMAC-SHA256(secret, timestamp.rawBody)` compared in constant time; the timestamp must be within five minutes; an event
   id is accepted once per tenant and provider; every failure looks the same to the caller (401); the connection comes from `resolve_public_entry` and must
   be for the same provider. The raw body the signature is checked over is captured by the app (`app.ts`); the fallback re-serialises the parsed body, which
   cannot be forged without the secret but may not match what the vendor signed: keep the raw-body capture on this route.
2. **Changed here (my lane):** the payload is now stored masked for every provider except the one named above. If a provider you add needs its raw payload
   back (for a mapper), say so and it goes on the list with an owner; the better design is the one in Vaibhav's finding 1.
3. **Not in the repository:** the P4-02 webhook mapping and the P4-14 telephony adapter. When they arrive, review them against the checklist below. Expect
   mobile numbers, names and call recordings in telephony payloads: the masking now covers the first two by key, and a recording is a file (omitted by length).

### The first integrations author and Dev 1 (vault, registry)

1. **Fixed:** an error about a credential reference carried the tenant id of the reference and the reference text. It now says only that the reference does
   not belong to this tenant, or that its format is wrong.
2. **Open, by design (OD-INT-001):** there is no production vault. `DevelopmentVaultAdapter` hands out deterministic placeholder credentials for any
   reference it does not know; the registry refuses it in production and for any PRODUCTION connection, so no real vendor can be called from production
   until a real vault exists. A production vault must keep the same messages (no tenant id, no reference text).
3. `checkHealth` of the Twilio adapter reports healthy when a credential was resolved: it does not probe the network (the code says so).

## Fixed in this lane while reviewing (all with tests)

- **The call-log summary** of every request (`maskedPayloadSummary`) masked a PAN, an Aadhaar number, an account number and a date of birth, but not a
  **name**, an **e-mail address**, a **mobile number**, an **address**, the **text of a message** or an **authorization value**. It now masks all of them by key
  (and an e-mail address wherever it is written), and a string over 500 characters (a file) becomes its length. `adapter-sanitize.spec.ts` (TEST-INT-SAN-001
  to 008). The four ports that delete the summary (DigiLocker, OCR, lender API, fraud vendor) keep doing so: a key the masker does not know would not be
  masked.
- **The simulated provider echoed its input** (a message text and number, a PAN) in its answer for any capability it had no special branch for. It no
  longer does, and it serves `MESSAGING.EMAIL`, which its descriptor already promised. `integration-guard-sweep.spec.ts`.
- **The real Twilio adapter invented a success** ("queued") for an SMS that was not a `SEND_SMS` request, outside production. A real provider never invents
  a success: it is refused in every environment now.
- **Three error messages** carried a tenant id, a credential reference or vendor text. Now fixed sentences (TEST-INT-SWEEP-032).

## Gaps the catalogue promises and nothing delivers (pinned by `TEST-INT-SWEEP-001`)

The capability descriptors name providers that have no adapter: **`SUREPASS`** (PAN and GST checks), **`SETU`** (bank check) and **`CLAMAV`** (document
scan; ClamAV is used directly by the document module, not as an adapter). A tenant that configures one of them gets "Provider adapter not registered" at
the first call. The test lists them by name, so a new gap fails the test and a closed one asks for the list to shrink. Not changed: removing a name from a
descriptor is not additive (Contracts section 15).

## Checklist for the next adapter (use it for P4-02 and P4-14 when they arrive)

1. The credential is read from the vault and sent in a header, never in a URL, a log, an error, an audit event or a result.
2. A timeout is set and clamped; a redirect is refused; the adapter never repeats a call that costs money or sends something.
3. Retry classes come from the HTTP status (429 and 5xx retry; 4xx does not); a vendor error is never read as a success and never as a default value.
4. The request holds only what the vendor needs; the result, the error and the metadata hold none of it and none of the vendor's text.
5. Anything simulated declares `simulated = true` and refuses by itself in production; the descriptor lists only providers that have an adapter.
6. It is added to `integration-guard-sweep.spec.ts` (the sweep walks the descriptors, so a new capability is picked up by itself), and its payload, if it
   arrives by webhook, is stored masked.
