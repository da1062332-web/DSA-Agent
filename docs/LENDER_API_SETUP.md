# Lender API connector: setup (P4-11)

Owner: Prathamesh (integrations, messaging and documents lane). Migration **0137 is not applied to hosted**. No lender has given this project its API
document, test credentials or a fixed outbound IP yet, so the request format in
`apps/api/src/modules/integrations/providers/lender-rest-adapter.ts` was **invented to be reasonable and has not been run against any lender**. The file
header lists every path, header and field to confirm. A lender whose API differs gets its own adapter file like that one, not a change to it.

## What it does

For a lender with a partner API:

1. A person submits the case with the channel **API** (`POST /v1/lender-cases/{id}/submission`). A `LENDER_API_PUSH` job pushes the **frozen
   submission package** (the same ZIP the pack download gives, with its hash checks) to the lender and records the lender's reference on the case.
2. The lender reports status by a **signed webhook**; the **sweep** (`LENDER_API_SWEEP`) asks about open cases as a fallback. Either way the lender's own
   word is mapped through the connection's **status map** and the case moves through the same service a person's click uses
   (`statusSource LENDER_API`): the same permission check, legal-transition rules, audit and outbox events.
3. A question from the lender becomes a lender query and a follow-up task for the **application's sales owner**.

## Setting up one lender

On the lender's page, **Lender API connection** (needs `integration.manage`):

| Field                | What to put                                                                                                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider             | `LENDER_REST` (the simulated `MOCK` is for testing and is refused for production)                                                                                         |
| Environment          | Sandbox or Production. One connection per lender and environment. A production API runtime uses production connections only.                                              |
| Credential reference | `vault://tenants/<your tenant id>/<sandbox or production>/<name>/credentials`. It must be your own tenant's and the same environment: the database refuses anything else. |
| Lender API address   | https only                                                                                                                                                                |
| Status words         | The lender's own words (plain words, at most 60 characters) and the status each means. Switching a connection on needs at least one.                                      |
| Polling              | Optional: how often open cases are asked about (5 to 1440 minutes, default 60)                                                                                            |

The vault entry holds **`apiKey`** (sent to the lender in an `Authorization: Bearer` header, never in a URL) and **`apiSecret`** (the key the lender's
webhook is signed with). Neither is ever stored in the database, shown on a screen, logged or returned. **There is no production vault yet (OD-INT-001):
the registry refuses the development vault and any simulated provider in production, so a real lender cannot be called from production until one exists.**

Give the lender the **webhook address** shown on the card: `<API address>/public/v1/lender-api/webhooks/<random path>`. The path is random and
unguessable and the call is also signed:

- `X-Lender-Timestamp`: epoch seconds, within 5 minutes of now.
- `X-Lender-Event-Id`: unique per event, up to 120 characters of letters, digits, `.`, `_`, `:`, `-`. A repeat is answered 200 and changes nothing.
- `X-Lender-Signature`: `v1=` and the hex HMAC-SHA256, with the connection's `apiSecret`, of `<timestamp>.<raw body>`.
- Body: `{"reference": "<the lender's reference>", "status": "<the lender's word>", "reason"?: "…", "query"?: {"text": "…", "dueDate"?: "YYYY-MM-DD"}}`.

Anything that does not verify gets the same 401, whatever was wrong. A verified call is kept (with free text made safe) and applied by the outbox relay, so
the lender is never made to wait for the case service.

## What is refused, on purpose

- A status word the map does not know, a lender reference no case carries, and a move the state machine refuses (a lender re-opening a closed case) are
  **recorded in the audit trail and not applied** (`lender_api.status_unmapped`, `lender_api.reference_unmatched`, `lender_api.transition_refused`).
- Text from a lender that looks like an identity or account number (a PAN, an Aadhaar number, a long digit run, a date of birth) is replaced by a fixed
  sentence before it is stored, in a query, a reason or a stored webhook.
- A rejection takes its normalised reason from the lender's own wording through the lender's **reason map** (`OTHER` when there is no entry).
- One tenant's credentials are never used for another; a lender's webhook path or secret cannot move another tenant's case.

## Failure handling

- A push that gets no answer, or a busy lender (429), throws, so the job queue tries again: **three attempts, 30 then 60 seconds apart**, always with the
  same idempotency key (`push-<case>-<attempt>`), so a lender that did take the case the first time does not get a second one.
- A job that fails all three stays `FAILED` in the queue with its last error: that is the **dead letter**. The next sweep says so once in the audit trail
  (`lender_api.push_dead_lettered`) and marks the connection's last sync as failed. The case page offers **Push again** (`POST
/v1/lender-cases/{id}/api-push`) to anyone with `lender_case.submit`.
- A refusal that a retry cannot change (the lender rejects the case, the credential is refused, the package is not valid) is recorded once
  (`lender_api.push_refused`, `lender_api.push_failed`) and finishes the job.
- A connection that is switched off, or has no usable provider, records `lender_api.push_skipped` and pushes nothing.

## On screen

- Lender page: the connection card (state, provider, environment, address, what the lender's words mean, the webhook address, last sync), **Test
  connection** and **Add / Edit connection** for `integration.manage`. A failed read is an error with a Retry button.
- Lender case page, in the Placement box: a badge, "Live from the lender's API" when the lender set the status, with when it last synced, and **Push again**
  for a case submitted by the API channel that the lender has not yet taken.

## Not built

- Any real lender: this is a generic REST connector with an assumed format. **Confirm with the first lender**: every path, header and field name;
  whether the package is sent inline (it is, as base64 in JSON, up to about 15 MB zipped) or should be fetched from a link; whether a push is idempotent
  on the key; the real status words and a sandbox.
- Structured applicant fields in the push (name, amount): the lender reads the documents in the package. Add them once the first lender's API says which.
- A lender that needs IP allow-listing: the API's outbound address on Render must be given to the lender. A lender that signs its webhook another way
  needs its own route like `POST /public/v1/lender-api/webhooks/{path}`.
- Per-case sync history: the card shows the connection's last sync, and each case's own history shows what the lender changed (source `LENDER_API`).
