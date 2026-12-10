// apps/web/src/features/platform-admin/create-tenant-model.spec.ts — API-TEN-001: the Create tenant form checks what the server checks.
import { describe, expect, it } from 'vitest';
import {
  EMPTY_TENANT_FORM,
  ROLE_PRESETS,
  suggestSlug,
  toProvisionBody,
  validateTenantForm,
  type CreateTenantForm,
} from './create-tenant-model';

const valid: CreateTenantForm = {
  legalName: 'Sharma Finserv Pvt Ltd',
  slug: 'sharma-finserv',
  tenantType: 'DSA_ORG',
  rolePreset: 'OWNER_ONLY',
  ownerName: 'Asha Sharma',
  ownerEmail: 'Asha@Example.com',
};

describe('API-TEN-001 Create tenant form', () => {
  it('TEST-TEN-FORM-001 a slug is suggested from the legal name: lower case, single dashes, at most 40 characters', () => {
    expect(suggestSlug('Sharma Finserv Pvt. Ltd.')).toBe('sharma-finserv-pvt-ltd');
    expect(suggestSlug('A & B Loans')).toBe('a-and-b-loans');
    const long = suggestSlug('x'.repeat(30) + ' ' + 'y'.repeat(30));
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long.endsWith('-')).toBe(false);
  });

  it('TEST-TEN-FORM-002 an empty form is refused field by field and a complete one passes', () => {
    expect(Object.keys(validateTenantForm(EMPTY_TENANT_FORM)).sort()).toEqual([
      'legalName',
      'ownerEmail',
      'ownerName',
      'slug',
    ]);
    expect(validateTenantForm(valid)).toEqual({});
  });

  it('TEST-TEN-FORM-003 the slug follows the server rule (3 to 40 of a-z, 0-9, dash)', () => {
    expect(validateTenantForm({ ...valid, slug: 'ab' }).slug).toBeDefined();
    expect(validateTenantForm({ ...valid, slug: 'Has Space' }).slug).toBeDefined();
    expect(validateTenantForm({ ...valid, slug: 'a'.repeat(41) }).slug).toBeDefined();
    expect(validateTenantForm({ ...valid, slug: 'abc-123' }).slug).toBeUndefined();
  });

  it('TEST-TEN-FORM-004 the request body is trimmed, the owner e-mail is lower-cased and no tenant id is sent', () => {
    const body = toProvisionBody({
      ...valid,
      legalName: '  Sharma Finserv Pvt Ltd ',
      ownerName: ' Asha Sharma ',
    });
    expect(body).toEqual({
      slug: 'sharma-finserv',
      legalName: 'Sharma Finserv Pvt Ltd',
      tenantType: 'DSA_ORG',
      rolePreset: 'OWNER_ONLY',
      admin: { email: 'asha@example.com', displayName: 'Asha Sharma' },
    });
  });

  it('TEST-TEN-FORM-005 the Small DSA starter is offered and goes into the request body; Owner only is the default', () => {
    expect(EMPTY_TENANT_FORM.rolePreset).toBe('OWNER_ONLY');
    expect(ROLE_PRESETS.map((p) => p.value)).toEqual(['OWNER_ONLY', 'SMALL_DSA']);
    expect(toProvisionBody({ ...valid, rolePreset: 'SMALL_DSA' }).rolePreset).toBe('SMALL_DSA');
  });
});
