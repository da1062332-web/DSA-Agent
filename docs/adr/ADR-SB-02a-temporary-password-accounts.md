# ADR-SB-02a: temporary-password accounts for new tenants and staff

- Status: accepted by the owner, 2026-12-10. Amends ADR-SB-02 (Architecture B) for one purpose.
- Context: e-mail invitations did not reach Gmail addresses, and a new tenant's first owner had no way to sign in at all (the tenant call
  created the owner as INVITED but queued no invitation). ADR-SB-02 keeps the Supabase service-role key in the provisioning worker only.
- Decision: when `ACCOUNT_PROVISIONING=TEMP_PASSWORD` the API creates the sign-in account itself, with a random one-time password and the
  tenant claim, and shows the password once to the administrator who made the account. The person is asked to choose their own password at
  first sign-in (a screen gate on `user_metadata.must_change_password`). Default is off: the e-mail flow and the worker are unchanged.
- What changes: `apps/api/src/accounts/` holds the Supabase calls and is imported by `server.ts` only. The API reads the key at start-up
  (`takeAccountProvisioningKey`) only in this mode, keeps it in memory, and still removes it from `process.env`.
  `apps/api/test/service-key-boundary.spec.ts` was updated (TEST-KEYB-06..08); the key rules for everything else still hold.
- What does not change: an administrator never activates anyone (D4). The account is bound and the invitation is SENT, and the first
  password sign-in activates the user through the same path as before. The password is never stored, logged or audited, and the idempotent
  replay of a request carries no password; a new one is issued from the user's page (`POST /v1/users/{id}/temporary-password`, INVITED staff only).
- Cost: a leak of the API process now exposes the key, which can create or change sign-in accounts. Keep the key out of logs, restrict
  who can open the API's environment, and rotate it if the API host is ever exposed. Turn the mode off to return to Architecture B.
- Not enforced on the server: the "must change password" step is a screen gate. A person holding the temporary password can call the API
  directly until they change it; the password expires with the invitation (7 days).
