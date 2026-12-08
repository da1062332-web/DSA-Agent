# Encryption — Open Decisions Requiring an Owner

Companion to `docs/security-architecture-decisions.md`. That document records what is built. This one records what is
**deliberately not built**, because each item needs a product, security or infrastructure decision that cannot be made
from inside the codebase. Nothing in this document has been acted on: no data has been deleted, cleared or rewritten,
and no new read path has been enabled.

Evidence is cited as `path:line` against the `devyani` branch.

---

## 1. Existing `payout_request.payment_ref_ciphertext` rows cannot be decrypted

### What changed

`apps/api/src/modules/finance/crypto.ts` now derives its key with HKDF-SHA-256 under the info string
`dsa:finance:payment-ref:v1`, and binds each ciphertext to its tenant and payout with AAD
(`payout_payment_ref:<tenantId>:<payoutId>`). Both are changes to the key and to the authenticated inputs, so a row
written before this change will not decrypt now, and never will.

### Why that is currently harmless

`decryptPaymentRef` has **no production caller**. The grep is exhaustive across `apps/api/src`, `apps/web/src` and
`packages`: the only hits are its own definition and the comment above it. The write path and the read path are
asymmetric by design:

- written at `finance/repository.ts:772-778` (insert) and `:889-890` (update)
- selected into the row type at `finance/repository.ts:104`
- **never mapped into a response.** The payout DTO at `finance-service.ts:2090` carries `payment_ref_masked` only.

So the full reference is write-only today. Users see the masked form (`******` plus the last four characters,
`crypto.ts: maskPaymentRef`), which is produced from the plaintext at write time and stored separately in
`payment_ref_masked`. Nothing in the product reads the ciphertext back, so nothing is currently broken.

### Why a read path must not simply be added

The stored format is self-describing — every value written by the current code begins with `aes256gcm:`. Values written
before it do not. `decryptPaymentRef` now refuses anything without that prefix, which fails closed. The earlier
behaviour was worse than failing: it base64-decoded the value and returned it as though it had been decrypted, so any
unauthenticated string was accepted as plaintext.

That prefix is what makes a compatibility path _possible_ later, but it does not make one _safe_ now. Enabling a reveal
feature today would throw on every pre-existing row.

### Decision needed

**Does finance ever need to reveal the full payment reference?**

| Option                               | What it means                                                                                                        | Cost                                                                                                                                                                                      |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. No — masked only**              | Drop the column from the read model and stop writing the ciphertext. The masked value already satisfies the UI.      | Cheapest. Removes an encrypted-data-at-rest obligation entirely. Irreversible for historic rows.                                                                                          |
| **B. Yes — forward only**            | Build the reveal path, gate it on the `aes256gcm:` prefix, and show historic rows as unavailable.                    | Small. No migration. Permanent two-tier data.                                                                                                                                             |
| **C. Yes — including historic rows** | A one-off migration that decrypts each old row under the pre-change derivation and re-encrypts it under the new one. | Needs the _old_ `ENCRYPTION_KEY`/`FINANCE_ENCRYPTION_KEY` value, a maintenance window, and an audited migration. Must be done before that secret is rotated or the data is unrecoverable. |

**Owner:** finance module owner plus whoever owns ADR-4D-10 data classification.
**Blocking for:** any "reveal payment reference" feature. Nothing else.

### Read-only query to size the problem

This counts rows and classifies them by format. It reads nothing sensitive and changes nothing.

```sql
SELECT
  count(*)                                                          AS total_rows,
  count(payment_ref_ciphertext)                                     AS with_ciphertext,
  count(*) FILTER (WHERE payment_ref_ciphertext LIKE 'aes256gcm:%') AS new_format_readable,
  count(*) FILTER (WHERE payment_ref_ciphertext IS NOT NULL
                     AND payment_ref_ciphertext NOT LIKE 'aes256gcm:%') AS legacy_unreadable
FROM payout_request;
```

If `legacy_unreadable` is `0`, option C costs nothing and option B is free. That is the likely answer in any
environment seeded after the change, and it should be checked on the hosted database before the decision is taken.

**Hosted, checked 2026-12-08 (Bhushan):** `payout_request` has 0 rows, so `legacy_unreadable` is 0. Nothing on hosted is lost
whichever option is chosen, and option B costs nothing there.

---

## 2. Historic `disbursement_tranche` values are base64, not ciphertext

### What is actually stored

The columns are named `utr_ciphertext` and `loan_account_ciphertext`
(`supabase/migrations/20261001000031_origination_sanction_disbursement.sql`), but the code that populated them never
encrypted anything:

```
const utrCiphertext = req.utr ? Buffer.from(req.utr).toString('base64') : null;
```

That is plain base64 — an encoding, not a cipher, reversible by anyone with read access to the row. So any historic
tranche holds a **recoverable UTR and loan account number**. ADR-4D-10 rejects storing both in the MVP, and an account
number is S3 under the project's data classification. This is a live compliance gap on existing data, not a cosmetic
naming problem.

New rows are clean: DEF-R11-01 made the API reject both fields (`sanctions/service.ts:440-450`) and write `null` to all
four columns (`:470-473`). The `maskFinancialIdentifier` helper that produced the masked values no longer exists in
`apps/api/src`. Nothing writes these columns any more — the exposure is entirely historic.

### Exactly what reads them

This determines the blast radius of each cleanup option, and the two column pairs are **not** equivalent.

**The two `_ciphertext` columns are already dead.** They are selected at
`origination/sanctions/repository.ts:261` and mapped onto the row object at `:280-282`, and they stop there. The DTO
mapper at `sanctions/types.ts:101-102` maps only the masked pair. `packages/contracts/src/sanction.ts:118-119` exposes
only `utrMasked` and `loanAccountMasked` — the contracts package is frozen at Gate 1, so the ciphertext cannot reach a
client without a contract change. **Clearing them would affect no code path.**

**The two `_masked` columns are live:**

- rendered as two table columns at `apps/web/src/features/sanctions/SanctionsListPage.tsx:230-243`
- used by that page's client-side search filter at `:99` (`t.utrMasked?.toLowerCase().includes(term)`)

Both render as `<NotSet />` when null, and new rows are already null, so the UI handles absence today. Clearing them
degrades to "Not set" rather than breaking, but it does silently remove whatever a user could previously match on in
search.

### Decision needed

**What happens to the historic values?** All three options are data mutations on a table nobody here owns, so none has
been performed.

| Option                                          | Effect                                                                                                                   | Residual risk                                                                                                                                      |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Clear the two `_ciphertext` columns only** | Removes the recoverable UTR and loan account number. No code path changes; the UI and its search keep working unchanged. | The masked remnant stays. Minimal: it is the documented display form.                                                                              |
| **B. Clear all four columns**                   | Full removal. Historic tranches show "Not set" for both columns and stop matching UTR search.                            | Users lose a reference they can currently see. Needs a note to the sanctions lane.                                                                 |
| **C. Leave as is**                              | No change.                                                                                                               | The compliance gap stands, and a future `SELECT *`, export, support query or database backup still carries decodable UTR and loan account numbers. |

**Recommendation, for the owner to confirm:** option A. It closes the actual exposure, costs no functionality, and is
the minimal change that satisfies ADR-4D-10. Option B is defensible if the masked value is also considered
in-scope-prohibited, which ADR-4D-10 does not currently say.

**Owner:** MOD-SND (sanctions) owner — `router.ts`, `service.ts` and `SanctionsPanel.tsx` in that module are marked
`owner: Dev 3 (MOD-SND)` — with compliance sign-off, because the chosen option is irreversible.
**Also needs:** confirmation of whether the columns should be dropped altogether in a later migration rather than left
nullable and empty.

### Read-only query to size the problem

```sql
SELECT
  count(*)                               AS total_tranches,
  count(utr_ciphertext)                  AS utr_recoverable,
  count(loan_account_ciphertext)         AS loan_account_recoverable,
  count(utr_masked)                      AS utr_masked_present,
  count(loan_account_masked)             AS loan_account_masked_present
FROM disbursement_tranche;
```

If the first two counts are `0`, there is nothing to clean and this item closes as "no action required".

**Hosted, 2026-12-08 (Bhushan, with the product owner's approval): option A applied.** The query found 5 tranches, 1 of them
(`trn_01M92F4NGSW5S0E9976B7Z36PH`) holding a base64 UTR and loan account number. Its two `_ciphertext` columns were set to
null in one transaction that would have rolled back unless exactly that row changed and none remained (`lock_version`
bumped). The values were not read, decoded or backed up. After: `utr_recoverable` 0, `loan_account_recoverable` 0; the
masked pair is kept, so the screen and its search are unchanged. Not checked: local and seeded databases, and database
backups taken before 2026-12-08, which still carry the old value until they expire. Still open: compliance sign-off
for the record, and whether the columns are dropped in a later migration.

---

## 3. Master key rotation beyond key-version derivation

Version-aware KEK derivation is implemented and tested (see `docs/security-architecture-decisions.md` §4). Moving
`KMS_KEY_VERSION` forward now produces genuinely different key material while existing envelopes keep opening under the
version they recorded.

What that mechanism does **not** cover: it derives every version from the same `KMS_MASTER_KEY`. Rotating the master key
_itself_ — the case where the old key material must stop being used because it may be compromised — needs the API to
hold more than one master key at a time, and therefore new configuration (a second environment variable, a key store
lookup, or the AWS KMS adapter in the blueprint). Inventing that configuration here would mean inventing provisioning,
so it has been left alone.

Note that the other encryption keys in the system have no `_PREVIOUS` variable at all. Where a key must be able to
change, the stored format carries a version byte instead and the old derivation stays readable — customer identity does
this (`identity-crypto.ts`: `0x01` SHA-256, `0x02` HKDF). That is the pattern to follow, not a parallel
`*_PREVIOUS` scheme.

### Decision needed

1. Does `KMS_MASTER_KEY` become a required production secret (an entry in `PRODUCTION_SECRET_VARIABLES`)? Adding it
   today would stop the API booting in every environment, since none provisions it.
2. Is rotation driven by key-version derivation from one master key, or by true multi-master-key rotation? Only the
   second needs new configuration.
3. What is the rotation cadence in practice? The blueprint says annual rotation on the AWS KMS root key, which is a
   different thing from `KMS_KEY_VERSION` and should not be conflated with it.

**Owner:** platform/infrastructure, with security sign-off.
