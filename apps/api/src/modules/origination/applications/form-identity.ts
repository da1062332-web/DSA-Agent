// Identity details for the bank application form (owner: Bhushan; a guest file in the applications module beside the pack download).
//   POST /v1/lender-cases/{id}/form-identity   lender_case.submit AND customer.reveal_sensitive; body { reason }; no Idempotency-Key
// The PDF that heads a banking partner package reads like a bank's own form, and a bank form carries the clear PAN, date of birth, mobile and
// email of every person on the file. This is the second route the clear values leave the API by, after POST /v1/customers/{id}/reveal, and it
// holds the same gates plus the consent a submission needs (CLAUDE.md, Data protection; ADR-4D-10 addendum 2026-12-16).
//
// Order of checks: both permissions (403); the body, a reason of 5 to 200 characters with no PAN, Aadhaar or account pattern (422); the case,
// found and in the caller's scope for lender_case.submit (404); a locked submission package, so the values are only ever read for a case that is
// going to a banking partner (409 INVALID_STATE); a fresh step-up, refused outright while the project has no second factor (401 / 403);
// then, per person on the file, the SHARE_WITH_LENDER consent naming this case's banking partner. A person without that consent, or whose
// customer record is outside the caller's customer.reveal_sensitive scope, is withheld: every value null and the reason named, never an error,
// so the form can still be built and the officer sees who is missing. The values are read by FormIdentityPort (crm/customers), which writes a
// customer.sensitive_revealed audit row per customer; this file writes one lender_case.form_identity_read row. Audit rows hold field names, counts and
// the reason, never a value.
//
// The response is Cache-Control: no-store and this POST takes no Idempotency-Key: the idempotency store keeps response bodies, and this body
// holds clear identity values. Nothing is stored on the server; a repeat download asks again and is audited again.
import { AppError, FormIdentityRequest, type FormIdentityPersonView } from '@dsa/contracts';
import type { Router } from 'express';
import { sql } from 'kysely';
import { requireSensitiveStepUp } from '../../../http/financial-step-up';
import { requireCtx } from '../../../http/request';
import type { ApiDeps } from '../../types';
import { applicationScope } from './applications';
import type { Row } from './db';

export function registerFormIdentityRoutes(router: Router, deps: ApiDeps): void {
  router.post('/lender-cases/:id/form-identity', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'lender_case.submit');
    deps.authz.requirePermission(ctx, 'customer.reveal_sensitive');
    const input = FormIdentityRequest.parse(req.body);
    const caseId = req.params.id;

    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      if (!deps.lenderCasePackagePort || !deps.consentPort || !deps.formIdentityPort) {
        throw AppError.of(
          'DEPENDENCY_UNAVAILABLE',
          'Identity details cannot be added to the form, so the form is built without them.',
        );
      }
      const view = await deps.lenderCasePackagePort.currentPackage(tx, caseId);
      if (!view) throw AppError.of('NOT_FOUND', 'Banking partner case not found.');
      const inScope = await sql<Row>`
        select id from loan_application where id = ${view.applicationId} and ${applicationScope(ctx, 'lender_case.submit')}`.execute(
        tx,
      );
      if (!inScope.rows[0]) throw AppError.of('NOT_FOUND', 'Banking partner case not found.');
      if (!view.packageId || !view.frozenAt) {
        throw AppError.of(
          'INVALID_STATE',
          'The banking partner case has no locked submission package yet. Build it first.',
          [{ field: 'package', issue: view.packageId ? 'PACKAGE_NOT_FROZEN' : 'NO_PACKAGE' }],
        );
      }
      requireSensitiveStepUp(deps.authz, ctx, 'Filling the form with identity details');

      const parties = (
        await sql<Row>`
          select id, customer_id, role from application_party
           where application_id = ${view.applicationId} and removed_at is null
           order by case role when 'PRIMARY' then 1 when 'CO_APPLICANT' then 2 else 3 end, created_at, id`.execute(
          tx,
        )
      ).rows;

      const consented = new Set<string>();
      for (const party of parties) {
        const customerId = String(party.customer_id);
        if (consented.has(customerId)) continue;
        const consent = await deps.consentPort.findActive(tx, {
          customerId,
          purpose: 'SHARE_WITH_LENDER',
          purposeTarget: view.lenderId,
        });
        if (consent) consented.add(customerId);
      }
      const read = new Map(
        (await deps.formIdentityPort.readForForm(tx, ctx, [...consented], input.reason)).map((r) => [
          r.customerId,
          r,
        ]),
      );

      const people: FormIdentityPersonView[] = parties.map((party) => {
        const customerId = String(party.customer_id);
        const base = { partyId: String(party.id), customerId, role: String(party.role) };
        const none = { pan: null, dateOfBirth: null, mobile: null, email: null };
        if (!consented.has(customerId)) return { ...base, withheld: 'NO_CONSENT', ...none };
        const values = read.get(customerId);
        if (!values) return { ...base, withheld: 'NOT_PERMITTED', ...none };
        return {
          ...base,
          withheld: null,
          pan: values.pan,
          dateOfBirth: values.dateOfBirth,
          mobile: values.mobile,
          email: values.email,
        };
      });

      await deps.audit.record(tx, ctx, {
        action: 'lender_case.form_identity_read',
        entityType: 'LENDER_CASE',
        entityId: caseId,
        after: {
          applicationId: view.applicationId,
          people: people.length,
          read: people.filter((p) => p.withheld === null).length,
          withheld: people.filter((p) => p.withheld !== null).length,
        },
        reason: input.reason,
        permissionUsed: 'lender_case.submit',
      });
      return { lenderCaseId: caseId, people, revealedAt: ctx.now.toISOString() };
    });

    res.set('Cache-Control', 'no-store');
    res.status(200).json(body);
  });
}
