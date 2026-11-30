# WhatsApp messaging: provider setup (P3-03)

Owner: Prathamesh (integrations and messaging lane). Migration **0132 is not applied to hosted**. No Twilio account, WhatsApp sender or sandbox exists
for this project yet, so the Twilio request, answer and signature formats in `apps/api/src/modules/integrations/providers/twilio-whatsapp.ts` were
read from Twilio's public documentation and **not run against Twilio**. Confirm them in a Twilio sandbox first (the list is at the top of that
file). Everything Twilio-specific is in that one file, so a different provider (Meta Cloud) is a new adapter, not a rewrite.

## What exists

| Piece                                                                                            | Where                                                                                                          |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Table changes: provider approval of a template, the `READ` status, replies, opt-outs             | `supabase/migrations/20261001000132_whatsapp_messaging.sql` (verify and rollback in `tools/sql/0132/`)         |
| Twilio WhatsApp adapter: template send, template approval lookup, callback signature and payload | `apps/api/src/modules/integrations/providers/twilio-whatsapp.ts`, `twilio-adapter.ts`                          |
| Port the messaging module uses (send, approval, read a callback)                                 | `apps/api/src/modules/integrations/whatsapp-port.ts`; contract `packages/contracts/src/ports/whatsapp-port.ts` |
| The WhatsApp channel, the send-guard checks, STOP handling                                       | `apps/api/src/modules/crm/messaging/` (`channel-adapter.ts`, `send-guard.ts`, `whatsapp-flows.ts`)             |
| Callback path for a connection                                                                   | created when a `MESSAGING.WHATSAPP` connection is saved (`integration-service.ts`)                             |
| Template list with provider approval, the customer's WhatsApp thread, the callback URL           | `apps/web/src/features/messaging/`, `features/integrations/`, the customer page                                |

## How a message goes

1. A person (or a script) calls `POST /v1/messages` with `channel: WHATSAPP`, a template code, the customer's mobile and the variable values.
2. The send-guard checks, in order: permission, recipient, **that the tenant has an active WhatsApp connection**, opt-out (database), quiet hours,
   template (approved in the CRM **and** by the provider, with a provider template id), variables, subject and scope, consent, hourly cap.
3. The adapter makes one HTTPS call to Twilio with the approved template and the variables in the order the template declares them. It is never
   repeated: a timeout is stored as a failed message with the reason `OUTCOME_UNKNOWN`, because Twilio may have sent it.
4. Twilio calls this API back with receipts (queued, sent, delivered, read, failed) and with the customer's replies. A receipt only moves a message
   forward. A reply is stored with PAN, Aadhaar, account numbers and dates of birth masked and capped at 1000 characters; the customer's number and
   the raw text are never stored. A reply that is just STOP (or STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT) stops WhatsApp messages to that number and
   withdraws the customer's CONTACT and MARKETING consents. Because consent purposes are not per channel, this also stops email and SMS to that
   customer until they consent again. **The project owner should confirm this.**

## Set up a tenant (sandbox)

1. **Vault.** Store the Twilio account SID and auth token under the reference `vault://tenants/<tenant_id>/sandbox/twilio/credentials` with the
   fields `accountSid` and `authToken`. There is no production vault yet (OD-INT-001): the registry refuses the development vault and any simulated
   provider in production, so **real WhatsApp cannot run in production until a production vault exists**. Do not work around that.
2. **Connection.** Integrations screen, "Configure New Integration Connection": provider `TWILIO`, capability `MESSAGING.WHATSAPP`, environment
   `SANDBOX`, the credential reference above and this configuration (no secrets):

   ```json
   { "whatsappFrom": "+14155238886", "statusCallbackUrl": "", "timeoutMs": 10000 }
   ```

   Optional keys: `messagingServiceSid` (replaces the sender number), `apiEndpoint` and `contentApiEndpoint` (a sandbox or a test double; https only).

3. **Callback URL.** Saving the connection creates its callback path; the connection row now shows the full URL
   (`<API address>/public/v1/webhooks/messaging/twilio/wa_...`). Edit the connection and set `statusCallbackUrl` to exactly that text, then paste the
   same URL into Twilio as the status callback and as the "when a message comes in" URL of the WhatsApp sender. Twilio signs its callbacks over that
   exact URL, so a different text means every callback is refused (401). An inactive connection has no callback path.
4. **Templates.** Create each template in Twilio's Content Template Builder and submit it for WhatsApp approval (it takes from minutes to a few days).
   Numbered variables there (`{{1}}`, `{{2}}`) are positions: the **order the variables are declared in the CRM template is the position**. Then create
   the template in the CRM (Messaging, New Template) with the channel WhatsApp, the provider template id (the `HX...` id), and the same variables in the
   same order. A second person approves it in the CRM. Finally use **Check approval status** on the template list: it asks Twilio and records the
   answer. A template can be sent only when both approvals are done.
5. **Try it.** Messaging, Dispatch: pick the template, the customer and the variables. The customer needs a live CONTACT consent (MARKETING for a
   marketing template).

### The four templates

| Code                | Suggested CRM body                                                                                                                    | Variables, in this order                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `lead-received`     | Hello {{customerName}}, thank you for your enquiry with {{companyName}}. Our team will call you within 1 hour.                        | customerName, companyName                         |
| `documents-pending` | Hello {{customerName}}, we still need {{documentName}} for your loan application {{applicationId}}. Please share it at your earliest. | customerName, documentName, applicationId         |
| `loan-sanctioned`   | Hello {{customerName}}, good news. Your loan of {{loanAmount}} from {{lenderName}} has been sanctioned.                               | customerName, loanAmount, lenderName              |
| `loan-disbursed`    | Hello {{customerName}}, your loan of {{loanAmount}} from {{lenderName}} has been disbursed. Thank you for choosing {{companyName}}.   | customerName, loanAmount, lenderName, companyName |

In Twilio the same texts use `{{1}}`, `{{2}}`, ... in that order. Send the amount already formatted (for example `Rs 5,00,000`). Never put a PAN, an
Aadhaar number, an account number or a date of birth in a variable.

## Hosted database

Apply migration 0132 **before** the application code of P3-03 is deployed (the code reads `provider_status` and `message_opt_out`):

```
npm run apply:hosted -w @dsa/tools -- 0132            # dry run: runs the checks, writes nothing
npm run apply:hosted -w @dsa/tools -- 0132 --confirm  # applies, with the checks before the commit
```

Rollback is `tools/sql/0132/rollback.sql`. It discards every STOP recorded since the apply, so stop the application first. It is refused while a
`READ` message or a customer reply exists (messages cannot be deleted); after the first reply or read receipt a rollback is a restore from the snapshot.

## What is not built

- **SMS** (P4-08). The Twilio adapter still has a simulated SMS answer for tests; it refuses in production.
- **Automatic sends from stage events and drip campaigns** (P4-08). Sending is manual or through the API today.
- **Free-text replies inside the 24-hour window.** Only approved templates are sent.
- **START or YES after a STOP** does not give consent back. The customer has to consent again through the consent form, and the number stays
  blocked on WhatsApp: an opt-out cannot be lifted in this task (the table is append-only, there is no screen for it). Lifting one needs its own
  task, with the customer's request and an audit event.
- **Signed callbacks from a provider other than Twilio.** Another provider needs its own signature and payload rules in `readCallback`.
- **A WhatsApp thread on the lead and application pages.** It is on the customer page only.
