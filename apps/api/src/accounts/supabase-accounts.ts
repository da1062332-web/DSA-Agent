// Supabase Auth administration for temporary-password accounts (owner: platform). This is the one place in the HTTP API that holds the
// service-role key, and it is created only when ACCOUNT_PROVISIONING=TEMP_PASSWORD (owner decision 2026-12-10, amending ADR-SB-02 for
// this purpose). server.ts is the only importer (apps/api/test/service-key-boundary.spec.ts). The tenant claim is written to
// app_metadata, the trusted claim, and is always the tenant of the caller's own row, never a value from a request. Errors carry fixed
// messages: never the key, a password, an e-mail address or a provider response body.
import { AppError } from '@dsa/contracts';
import { generateTemporaryPassword, type AccountProvisionerPort } from './port';

export interface SupabaseAccountsOptions {
  supabaseUrl: string;
  serviceRoleKey: string;
  fetchImpl?: typeof fetch;
}

type Json = Record<string, unknown> | null;

interface Found {
  id: string;
  tenantId: string | null;
}

function toFound(raw: unknown): Found | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const u = raw as { id?: unknown; app_metadata?: { tenant_id?: unknown } | null };
  if (typeof u.id !== 'string') return undefined;
  return {
    id: u.id,
    tenantId: typeof u.app_metadata?.tenant_id === 'string' ? u.app_metadata.tenant_id : null,
  };
}

export function createSupabaseAccountProvisioner(opts: SupabaseAccountsOptions): AccountProvisionerPort {
  const base = opts.supabaseUrl.replace(/\/+$/, '');
  const fetchImpl = opts.fetchImpl ?? fetch;
  const headers = {
    apikey: opts.serviceRoleKey,
    Authorization: `Bearer ${opts.serviceRoleKey}`,
    'Content-Type': 'application/json',
  };

  const unavailable = (status?: number) =>
    AppError.of('DEPENDENCY_UNAVAILABLE', 'The sign-in service did not accept the request.', [
      { field: 'supabase', issue: status ? String(status) : 'network_error' },
    ]);

  async function call(method: string, path: string, body?: unknown): Promise<{ status: number; json: Json }> {
    let res: Response;
    try {
      res = await fetchImpl(`${base}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw unavailable();
    }
    const json = (await res.json().catch(() => null)) as Json;
    return { status: res.status, json };
  }

  async function findByEmail(email: string): Promise<Found | undefined> {
    const wanted = email.toLowerCase();
    for (let page = 1; ; page++) {
      const r = await call('GET', `/auth/v1/admin/users?page=${page}&per_page=200`);
      if (r.status !== 200) throw unavailable(r.status);
      const users = Array.isArray(r.json?.users) ? (r.json?.users as unknown[]) : [];
      for (const u of users) {
        const mail = (u as { email?: unknown }).email;
        if (typeof mail === 'string' && mail.toLowerCase() === wanted) return toFound(u);
      }
      if (users.length < 200) return undefined;
    }
  }

  const notAvailable = () =>
    AppError.of('VALIDATION_ERROR', 'This e-mail address cannot be used for a new account.', [
      { field: 'email', issue: 'EMAIL_NOT_AVAILABLE' },
    ]);

  return {
    async createWithTemporaryPassword({ email, displayName, tenantId }) {
      const temporaryPassword = generateTemporaryPassword();
      const created = await call('POST', '/auth/v1/admin/users', {
        email,
        password: temporaryPassword,
        email_confirm: true,
        user_metadata: { display_name: displayName, must_change_password: true },
        app_metadata: { tenant_id: tenantId },
      });
      const account = created.status < 300 ? toFound(created.json) : undefined;
      if (account) return { subject: account.id, temporaryPassword, reused: false };

      // An account for this e-mail exists. It is taken over only when it already belongs to this tenant (an earlier attempt that
      // stopped half way); one with no claim or another tenant's claim is never adopted.
      if (created.status !== 422 && created.status !== 409) throw unavailable(created.status);
      const existing = await findByEmail(email);
      if (!existing || existing.tenantId !== tenantId) throw notAvailable();
      const reset = await call('PUT', `/auth/v1/admin/users/${encodeURIComponent(existing.id)}`, {
        password: temporaryPassword,
        user_metadata: { display_name: displayName, must_change_password: true },
      });
      if (reset.status >= 300) throw unavailable(reset.status);
      return { subject: existing.id, temporaryPassword, reused: true };
    },

    async resetTemporaryPassword({ subject, tenantId }) {
      const current = await call('GET', `/auth/v1/admin/users/${encodeURIComponent(subject)}`);
      if (current.status === 404) throw AppError.of('NOT_FOUND', 'The sign-in account was not found.');
      if (current.status !== 200) throw unavailable(current.status);
      if (toFound(current.json)?.tenantId !== tenantId) throw notAvailable();
      const temporaryPassword = generateTemporaryPassword();
      const r = await call('PUT', `/auth/v1/admin/users/${encodeURIComponent(subject)}`, {
        password: temporaryPassword,
        user_metadata: { must_change_password: true },
      });
      if (r.status >= 300) throw unavailable(r.status);
      return { temporaryPassword };
    },

    async changeEmail({ subject, tenantId, currentPassword, newEmail }) {
      const current = await call('GET', `/auth/v1/admin/users/${encodeURIComponent(subject)}`);
      if (current.status === 404) throw AppError.of('NOT_FOUND', 'The sign-in account was not found.');
      if (current.status !== 200) throw unavailable(current.status);
      if (toFound(current.json)?.tenantId !== tenantId) throw notAvailable();
      const oldEmail = (current.json as { email?: unknown } | null)?.email;
      if (typeof oldEmail !== 'string') throw unavailable();
      // The current password is checked with a real sign-in at the sign-in service, so a stolen session alone cannot move the account.
      const check = await call('POST', '/auth/v1/token?grant_type=password', {
        email: oldEmail,
        password: currentPassword,
      });
      if (check.status === 400 || check.status === 401 || check.status === 422) {
        throw AppError.of('VALIDATION_ERROR', 'The current password is not correct.', [
          { field: 'currentPassword', issue: 'INCORRECT' },
        ]);
      }
      if (check.status !== 200) throw unavailable(check.status);
      if (oldEmail.toLowerCase() === newEmail.toLowerCase()) return;
      const taken = await findByEmail(newEmail);
      if (taken && taken.id !== subject) throw notAvailable();
      const r = await call('PUT', `/auth/v1/admin/users/${encodeURIComponent(subject)}`, {
        email: newEmail,
        email_confirm: true,
      });
      if (r.status === 422 || r.status === 409) throw notAvailable();
      if (r.status >= 300) throw unavailable(r.status);
    },

    async deleteAccount(subject) {
      const r = await call('DELETE', `/auth/v1/admin/users/${encodeURIComponent(subject)}`);
      if (r.status >= 300 && r.status !== 404) throw unavailable(r.status);
    },
  };
}
