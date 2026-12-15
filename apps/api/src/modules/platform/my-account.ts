// The signed-in person's own sign-in e-mail (owner decision 2026-12-15): POST /v1/me/email. It works for every kind of login, a connector
// portal login included (the connector identity gate lets this one route through). The person proves their current password; the sign-in
// account and the e-mail on their user record change together, in this order, and an audit record says that it happened, never which
// address. Needs the temporary-password account service (ACCOUNT_PROVISIONING=TEMP_PASSWORD); without it the answer says so.
// The password itself is changed in the browser by the sign-in service, which asks for the current password there.
import { AppError } from '@dsa/contracts';
import type { Router } from 'express';
import { sql } from 'kysely';
import { z } from 'zod';
import { requireCtx } from '../../http/request';
import type { ApiDeps } from '../types';

export const ChangeMyEmailRequest = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    currentPassword: z.string().min(1).max(256),
  })
  .strict();

export function registerMyAccountRoutes(router: Router, deps: ApiDeps): void {
  router.post('/me/email', async (req, res, next) => {
    try {
      const ctx = requireCtx(req);
      const parsed = ChangeMyEmailRequest.safeParse(req.body);
      if (!parsed.success) {
        throw AppError.of(
          'VALIDATION_ERROR',
          'Enter a valid e-mail address and your current password.',
          parsed.error.issues.map((i) => ({ field: String(i.path[0] ?? ''), issue: i.code })),
        );
      }
      const accounts = deps.accounts;
      if (!accounts) {
        throw AppError.of(
          'DEPENDENCY_UNAVAILABLE',
          'Changing the e-mail address is not turned on for this system.',
        );
      }
      const { email, currentPassword } = parsed.data;
      const principal = ctx.principal;
      // Ask for the person's own row: the stored subject is what the sign-in account is known by.
      const person = await deps.txRunner.withTenantTx(ctx, async (tx) => {
        const r = await sql<{ idp_subject: string; email: string }>`
          SELECT idp_subject, email::text AS email FROM app.app_user
           WHERE tenant_id = ${principal.tenantId} AND id = ${principal.id}`.execute(tx);
        return r.rows[0];
      });
      if (!person) throw AppError.of('NOT_FOUND', 'Your user record was not found.');

      await accounts.changeEmail({
        subject: person.idp_subject,
        tenantId: principal.tenantId,
        currentPassword,
        newEmail: email,
      });
      try {
        await deps.txRunner.withTenantTx(ctx, async (tx) => {
          await sql`
            UPDATE app.app_user SET email = ${email}, lock_version = lock_version + 1, updated_by = ${principal.id}
             WHERE tenant_id = ${principal.tenantId} AND id = ${principal.id}`.execute(tx);
          await deps.audit.record(tx, ctx, {
            action: 'user.own_email_changed',
            entityType: 'USER',
            entityId: principal.id,
            after: { changed: true },
            permissionUsed: 'SELF',
          });
        });
      } catch (err) {
        // The sign-in account has the new address but the record could not take it. Put the old address back so the two agree.
        await accounts
          .changeEmail({
            subject: person.idp_subject,
            tenantId: principal.tenantId,
            currentPassword,
            newEmail: person.email,
          })
          .catch(() => undefined);
        const code = (err as { code?: string }).code;
        if (code === '23505') {
          throw AppError.of('VALIDATION_ERROR', 'This e-mail address cannot be used.', [
            { field: 'email', issue: 'EMAIL_NOT_AVAILABLE' },
          ]);
        }
        throw err;
      }
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });
}
