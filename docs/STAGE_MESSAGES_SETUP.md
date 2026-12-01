# Stage messages, SMS, email and drip campaigns: setup (P4-08)

Owner: Prathamesh (integrations and messaging lane). Migration **0135 is not applied to hosted**. No Twilio SMS sender, DLT registration or email
provider account exists for this project yet, so the SMS and email request and answer formats in
`apps/api/src/modules/integrations/providers/twilio-sms.ts` and `resend-email.ts` were read from the vendors' public documentation and **not run
against a real account**. Each file lists what to confirm. Everything vendor-specific is in those files, so another email provider (SES, SendGrid)
is one new file like `resend-email.ts`, not a rewrite.

## What happens, in plain words

When something happens to a customer's loan, the system sends them a message by itself, **only for a tenant that has switched this on**, and only on
a channel where the tenant has written and approved a template for that moment:

| Moment (event)                                   | Template code             | Who is told                |
| ------------------------------------------------ | ------------------------- | -------------------------- |
| A lead is created                                | `stage.lead-created`      | the lead                   |
| An application is sent to a lender ("logged in") | `stage.application-login` | the application's customer |
| A lender raises a query on the case              | `stage.query-raised`      | the application's customer |
| The application is sanctioned                    | `stage.sanctioned`        | the application's customer |
| The application is rejected                      | `stage.rejected`          | the application's customer |
| The application is fully disbursed               | `stage.disbursed`         | the application's customer |

A part payment (`PARTIALLY_DISBURSED`) is not announced. The six codes are fixed in the product; what is said is the tenant's own template.

For each event the system books one job per channel (SMS, email, WhatsApp) that has an approved template with that code. The job sends through the
**same guard a person's send goes through**: permission, recipient, provider connected, opt-out, quiet hours (21:00 to 09:00 in the tenant's time
zone), approved template (and for WhatsApp the provider's approval, and for SMS in production the DLT registration), variables, consent, hourly cap
of 5 per customer.

- **Quiet hours or the hourly cap:** the message is booked again for the next time it is allowed, at most 3 times, then it is given up and recorded
  as skipped.
- **Any other no** (no consent, the customer opted out, no approved template, no mobile or address, a variable with no value, provider not connected):
  nothing is sent and an audit event `message.stage_skipped` records the channel, the template code, the subject and the reason, never a number, an
  address or any text. This is how to answer "why did this customer get nothing?".
- **Exactly once:** the same event delivered twice, a job run twice, or two workers on the same job send one message. A send is attempted once; a
  timeout is stored as a failed message with reason `OUTCOME_UNKNOWN` and is never repeated, because the provider may have sent it.

## Turn it on for a tenant

The switch is the tenant flag `messaging.stage_events` (default off, owner Prathamesh). A platform administrator sets it in the platform console
(feature flags, per tenant: `PUT /platform/v1/tenants/{tenantId}/flags/messaging.stage_events`). The flag is read again when each job runs, so
turning it off stops what is still waiting.

Before turning it on, a tenant needs: an SMS and/or email connection (below), an approved template per stage and channel, and customers who have
given consent. Without consent nothing is sent; that is by design.

## Templates

Create them on the Messaging screen (New Template), channel SMS or Email, with the stage code as the code, and have a second person approve them.
**A version number belongs to the code, not to the channel**: if `stage.sanctioned` already has version 1 for SMS, the email template becomes
version 2. The system always uses the newest approved English version on each channel.

The variables a stage message may fill are a fixed list. A template that uses any other name, or a name with no value for this customer, is skipped
with the reason `VARIABLE_UNAVAILABLE` and never sent half empty.

| Variable        | Value                                                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------------------- |
| `customerName`  | the lead's or customer's name                                                                                   |
| `companyName`   | the tenant's legal name                                                                                         |
| `applicationId` | the application's id                                                                                            |
| `lenderName`    | the lender of the case (the one in the query event, else the application's latest case)                         |
| `loanAmount`    | the sanctioned amount for `stage.sanctioned` and `stage.disbursed`, else the amount asked for, as `Rs 5,00,000` |
| `dueDate`       | **never filled today** (no event carries one); do not use it                                                    |

Suggested wording (adapt it; an SMS in India must match the text registered on DLT exactly):

| Code                      | Body                                                                                                      | Variables                                           |
| ------------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `stage.lead-created`      | Dear {{customerName}}, thank you for your enquiry with {{companyName}}. We will call you shortly.         | customerName, companyName                           |
| `stage.application-login` | Dear {{customerName}}, your application {{applicationId}} has been sent to {{lenderName}}.                | customerName, applicationId, lenderName             |
| `stage.query-raised`      | Dear {{customerName}}, {{lenderName}} has a question on application {{applicationId}}. Please contact us. | customerName, lenderName, applicationId             |
| `stage.sanctioned`        | Dear {{customerName}}, your loan {{applicationId}} of {{loanAmount}} is sanctioned by {{lenderName}}.     | customerName, applicationId, loanAmount, lenderName |
| `stage.rejected`          | Dear {{customerName}}, {{lenderName}} could not approve application {{applicationId}}. Please contact us. | customerName, lenderName, applicationId             |
| `stage.disbursed`         | Dear {{customerName}}, your loan {{applicationId}} of {{loanAmount}} has been disbursed.                  | customerName, applicationId, loanAmount             |

An email template can carry a subject (one line, up to 200 characters; the variables can be used in it). With no subject the email says
"An update about your loan enquiry". Email is plain text.

A template body must not contain a PAN, Aadhaar number, a long account-like number or a date of birth: the same rule as every free-text field.

## SMS (Twilio, India)

1. **Vault.** Store the Twilio account SID and auth token under `vault://tenants/<tenant_id>/<environment>/twilio/credentials` with the fields
   `accountSid` and `authToken` (the same reference as WhatsApp may be used). There is no production vault yet (OD-INT-001): the registry refuses the
   development vault and any simulated provider in production, so **real SMS cannot run in production until a production vault exists**.
2. **DLT registration (India).** Commercial SMS to Indian numbers must use a sender header (the "sender id") and a template both registered on the
   operators' DLT platform. Register the business (you get the **principal entity id**), the header, and each SMS text (you get a **DLT template id**
   per text). Registration is done with an operator or through Twilio's India onboarding and can take days.
3. **Connection.** Integrations screen: provider `TWILIO`, capability `MESSAGING.SMS`, the credential reference, and this configuration (no secrets):

   ```json
   { "senderId": "DSACRM", "dltEntityId": "1101234567890123456", "timeoutMs": 10000 }
   ```

   `senderId` is the registered header (3 to 11 letters or digits) or a number in E.164 form. `dltEntityId` is required for production.
   Optional: `apiEndpoint` (https only; a sandbox or test double).

4. **Template.** On each SMS template, fill **DLT template id** (and the entity id, if it differs from the connection's). **In production, an SMS
   template without a DLT template id is refused by the guard** (`TEMPLATE_NOT_APPROVED`), and nothing is sent. The DLT ids may be added after the
   text is approved; the text itself cannot change after approval.
5. No delivery receipt is read for SMS in this task: an SMS the provider accepted stays `SENT`.

The wire names Twilio uses for the DLT fields (`DltEntityId`, `DltTemplateId`) are an assumption to confirm against Twilio's India SMS guidelines
before the first real send.

## Email (Resend first)

1. **Vault.** Store the API key under `vault://tenants/<tenant_id>/<environment>/resend/credentials` with the field `apiKey`.
2. **Sender domain.** In the provider account, add the sending domain and publish the DNS records it gives you (SPF, DKIM, and DMARC for the
   domain). Until the domain is verified the provider refuses every send (the message is recorded as failed, `PROVIDER_REFUSED`).
3. **Connection.** Integrations screen: provider `RESEND`, capability `MESSAGING.EMAIL`, the credential reference, and:

   ```json
   { "fromAddress": "Loans <loans@mail.your-domain.example>", "timeoutMs": 10000 }
   ```

4. The email vendor is still an open decision in the plan. Resend was built first; the format is in `resend-email.ts`.

## Drip campaigns

A drip campaign is a short run of reminders for a **new lead**: 1 to 7 steps, each with a delay, a channel (SMS, email or WhatsApp) and the code of an
approved template. All the steps must fall within 7 days of the lead being created. It starts only on `lead.created` today.

**Screen:** Messaging, Campaigns tab. **API:** `POST/GET /v1/drip-campaigns`, `GET/PATCH /v1/drip-campaigns/{id}`,
`POST /v1/drip-campaigns/{id}/activation` and `/pause`, `GET /v1/drip-campaigns/{id}/enrolments`. A person with `message_template.manage` creates,
changes, activates and pauses; `message.send` may read.

1. **Create** a draft. Every step must name a template that exists, in English, **approved**, on that step's channel (a step that does not is refused,
   naming the step). Create and approve the templates first.
2. **Change** it: the steps only while it is a draft; its name and its two stop switches while it is a draft or paused. An active campaign cannot be
   changed; pause it first.
3. **Activate** it. The templates are checked again. From then on every new lead is enrolled once, and the first step is booked after its delay.
   A campaign is its own switch: it runs whether or not `messaging.stage_events` is on.
4. **Pause** it. Every waiting run stops at once with the reason "campaign paused". Starting it again enrols only leads created from then on; the
   stopped runs are not revived.

Each step is sent through the **same guard as any message** (consent, opt-out, quiet hours, approved template, provider). A step due in the quiet hours
(21:00 to 09:00 in the tenant's time zone) is moved to the first moment they are over. A step blocked by the quiet hours or the hourly cap is booked
again, up to 3 times, then that one step is skipped and the run goes on with the next.

**A run stops, with its reason, when:**

| Reason shown      | What happened                                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Replied           | The customer replied on WhatsApp (only if the campaign's "stop on reply" is on, which is the default).                          |
| Opted out         | The customer sent STOP, or the number is on the opt-out list for that channel.                                                  |
| Consent withdrawn | The customer's consent was withdrawn, or there is no live consent for the step.                                                 |
| Stage changed     | The lead is no longer in the state it was in when it was enrolled (only if "stop on stage change" is on, which is the default). |
| Campaign paused   | The campaign was paused.                                                                                                        |
| No contact        | The lead has no usable number or address for the step's channel.                                                                |
| Step unavailable  | The step cannot be sent: no approved template, a variable with no value, the provider not connected.                            |

A reply, an opt-out and a consent withdrawal also stop a waiting run **immediately** (not only when the next step falls due). The other conditions are
checked when a step falls due, before anything is sent. A message the provider refused, or whose outcome is unknown, counts as a finished step: it is
never repeated, and the next step is still sent.

An SMS or email step stops only by consent, an opt-out or a stage change: replies to SMS and email are not read (see below).

## What is not built

- **Replies** to an SMS or an email are not read (only WhatsApp replies are, from P3-03). A customer who texts STOP to an SMS is not opted out by this
  system; the provider's own opt-out list applies.
- **Email unsubscribe link** and delivery or bounce reports for SMS and email. An accepted message is `SENT` and stays so.
- **Languages:** only English templates are used (a lead has no language field yet).
- **The `dueDate` variable** is never filled.
- A stage message needs the stage events above; other changes of status say nothing.
- No retry of a send whose outcome is unknown, on purpose.
- **Drip campaigns** start only on a new lead, are English only, and are not shared between tenants. There is no archive, and a stopped run is never revived.
