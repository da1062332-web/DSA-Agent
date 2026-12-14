# Test "Banking partner emails" from both sides

You need two Gmail accounts. You create them yourself (Google asks for a password and a phone check).

| Name in this guide  | What it plays                                | Suggested address (any free one is fine) |
| ------------------- | -------------------------------------------- | ---------------------------------------- |
| **Bank mailbox**    | the banking partner, sends the status emails | `demo.bankdesk.test@gmail.com`           |
| **Company mailbox** | your DSA's inbox, where the script runs      | `demo.dsa.inbox.test@gmail.com`          |

Synthetic data only: no real names, numbers or documents in any test email.

## You do not need to redeploy to test

Gmail can only reach a server on the internet, not your computer. The deployed server already receives emails, and it shares its
database with your local app. So:

- the email goes: Gmail > **deployed server** > database
- you watch and click **Accept** on your **local** app, with the new screens

Only step A1 is done on the deployed website, because the secret must be made by the server that receives the email.

## A. One-time setup

1. **Owner, on the deployed website:** Banking partner emails > **Create inbound address** (or **Rotate signing secret** if one
   exists) and switch it on. Copy the secret. If the screen shows only a path, put the server's address (`https://...onrender.com`)
   in front of it.
2. **Company mailbox:** follow steps 3 to 5 of [README.md](README.md). Add `SENDER_DOMAINS` = `gmail.com`, so Google's own
   welcome mail is not sent to the CRM.
3. **Owner:** Banking partners > **HDFC** > card **Status from email** > **Set up**:

   | Field               | Value                                                           |
   | ------------------- | --------------------------------------------------------------- |
   | Sender domain       | `gmail.com`                                                     |
   | Subject contains    | leave empty                                                     |
   | Reference pattern   | `\b(HDFC-\d{3,8})\b`                                            |
   | Words               | keep the four filled in: logged in, query, sanctioned, declined |
   | Apply automatically | **off**                                                         |
   | Rule on             | on                                                              |

4. **A case the emails are about:** on an application whose documents are accepted or waived and whose customer has given consent
   to share with HDFC: **New Banking Partner Attempt** (HDFC) > **Build Package** > **Submit**, reference `HDFC-1006`.

## B. Send from the Bank mailbox to the Company mailbox

Send them **one at a time, in this order**. After each, wait up to 5 minutes (or run `relayNewEmails` once in the script editor),
then reload **Banking partner emails** as Loan operations.

| #   | Subject                 | Body                                                | What you should see                                                            | Then do                                                                                    |
| --- | ----------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| 1   | `HDFC-1006 logged in`   | `Your file has been received.`                      | Reference HDFC-1006, Under processing, "rule asks for review", Sender verified | **Accept**: case is Under processing                                                       |
| 2   | `HDFC-1006 sanctioned`  | `Approval attached.`                                | Approved (the screen's word for sanctioned), waiting for review                | leave it waiting                                                                           |
| 3   | `HDFC-1006 query`       | `Please send the latest salary slip.`               | Query raised                                                                   | **Accept**: case is Query raised                                                           |
| 4   | (the email from step 2) |                                                     |                                                                                | **Accept**: refused, a case with an open query cannot move to Approved. Then **Reject** it |
| 5   | `HDFC-9999 logged in`   | `Wrong file number.`                                | "No case of this banking partner carries the reference"                        | **Reject**                                                                                 |
| 6   | `Monthly newsletter`    | `New offers this month.`                            | "No banking partner reference found"                                           | **Reject**                                                                                 |
| 7   | `HDFC-1006 update`      | `PAN ABCDE1234F, mobile 98765 43210, please check.` | No status word; the made-up PAN and mobile are **not** readable in the excerpt | **Reject**                                                                                 |

Then on the case click **Respond to Query**, send `HDFC-1006 sanctioned` again, and **Accept**: the case is Approved.

## C. Checks from the other side

- **Status line:** at the top of Banking partner emails, Loan operations sees "Email service: on. Last email received ...".
- **Off switch:** Owner turns the inbox off. Send one more email: nothing appears, and the script log says `answered 401`.
  Turn it on again: the same email arrives on the next run.
- **Same email twice:** run `relayNewEmails` again. Nothing new appears.
- **Only the reviewer can act:** an account without "update case status" (for example a telecaller) has no menu entry.

## If a step does not match

Write down the step number, the text under **Outcome**, and the last line of the script's **Executions** log.
