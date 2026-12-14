# Connect a Gmail account to "Banking partner emails"

A banking partner's status email reaches the CRM like this:

```
Banking partner -> a Gmail account used only for this -> gmail-relay.gs (every 5 minutes) -> CRM -> Banking partner emails
```

The CRM keeps only the parsed fields and a masked extract, never the email itself. Attachments are not sent.
**Use synthetic data only:** the emails pass through Google.

## Setup (once)

1. **In the deployed CRM**, signed in as the Owner, open **Banking partner emails** and click **Create inbound address**.
   Copy the address and the secret. The secret is shown only once.
   Do this on the deployed website, not on your own computer: an email service cannot reach `localhost`, and a secret made by a local API
   without the server's `APP_SIGNING_SECRET` does not work on the server.
2. Create a **new Gmail account** that is used only for banking partner emails.
3. Signed in as that account, open <https://script.google.com>, create a **New project**, and replace its code with the content of
   `gmail-relay.gs`.
4. Open **Project Settings > Script properties** and add:

   | Property         | Value                                                                                           |
   | ---------------- | ----------------------------------------------------------------------------------------------- |
   | `INBOUND_URL`    | the address from step 1                                                                         |
   | `SIGNING_SECRET` | the secret from step 1                                                                          |
   | `SENDER_DOMAINS` | recommended: the banking partners' domains, comma separated (other mail is not sent to the CRM) |

5. In the editor choose the function **installTrigger** and click **Run**. Google asks you to allow access to this Gmail account and to
   external requests; it also warns that the app is not verified, because it is your own script.
6. For each banking partner, open it under **Banking partners** and set the card **Status from email**.

Only mail that arrives after step 5 is sent.

## Try it

For a demo without a real bank, use a second Gmail account as the bank: [TESTING.md](TESTING.md) has the setup, the test emails and
what each should show. A rule with sender domain `gmail.com` is for that demo only: anyone who has Gmail matches it. Use the
partner's real domain afterwards.

## If nothing arrives

Open the script's **Executions** page. Each run ends with `relay: sent N, refused N, failed N`.

| You see                | Meaning                                                           |
| ---------------------- | ----------------------------------------------------------------- |
| `the CRM answered 401` | wrong secret or address, or the inbox is switched off             |
| `the CRM answered 0`   | the CRM could not be reached; it is tried again                   |
| `refused` above 0      | the CRM did not accept the message's shape; it is not tried again |
| `sent 0` every time    | no new mail, or its domain is not in `SENDER_DOMAINS`             |

To stop: switch the inbox off in the CRM, or delete the trigger under **Triggers**. If the secret may have leaked, click
**Rotate signing secret** and update `SIGNING_SECRET`.

## For another email service

Any service can deliver: POST JSON `{ messageId, from, subject, text, authentication }` to the inbound address with
`X-Email-Timestamp` (seconds) and `X-Email-Signature: v1=<hex HMAC-SHA256(secret, timestamp + "." + body)>`.
Report `authentication.dkim` only from your own mail server's result: it is what lets an email move a case without a person.
