// apps/web/src/features/platform-admin/create-tenant-model.ts
// API-TEN-001: the form behind "Create tenant". The rules here mirror TenantProvision in
// apps/api/src/modules/platform-admin/tenant-lifecycle.ts so a mistake is shown beside the field, not as a 422 after submit.

export const TENANT_TYPES = [
  { value: 'DSA_ORG', label: 'DSA organisation' },
  { value: 'NBFC_DISTRIBUTION', label: 'NBFC distribution' },
] as const;

export type TenantTypeValue = (typeof TENANT_TYPES)[number]['value'];

/** The roles a new tenant starts with (M-189). The Owner role is always made. */
export const ROLE_PRESETS = [
  {
    value: 'OWNER_ONLY',
    label: 'Owner only',
    hint: 'The tenant builds its own roles in Access control.',
  },
  {
    value: 'SMALL_DSA',
    label: 'Small DSA (one location, a few agents)',
    hint: 'Also adds Relationship manager, Telecaller, Loan operations and Finance executive, with their permissions set.',
  },
] as const;

export type RolePresetValue = (typeof ROLE_PRESETS)[number]['value'];

export interface CreateTenantForm {
  legalName: string;
  slug: string;
  tenantType: TenantTypeValue;
  rolePreset: RolePresetValue;
  ownerName: string;
  ownerEmail: string;
}

export const EMPTY_TENANT_FORM: CreateTenantForm = {
  legalName: '',
  slug: '',
  tenantType: 'DSA_ORG',
  rolePreset: 'OWNER_ONLY',
  ownerName: '',
  ownerEmail: '',
};

export type CreateTenantErrors = Partial<Record<keyof CreateTenantForm, string>>;

/** A starting slug from the legal name: lower case, letters and digits, single dashes, at most 40 characters. */
export function suggestSlug(legalName: string): string {
  return legalName
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

export function validateTenantForm(form: CreateTenantForm): CreateTenantErrors {
  const errors: CreateTenantErrors = {};
  const legalName = form.legalName.trim();
  if (legalName.length < 3 || legalName.length > 200)
    errors.legalName = 'Enter the legal name (3 to 200 characters).';
  if (!/^[a-z0-9-]{3,40}$/.test(form.slug)) {
    errors.slug = 'Use 3 to 40 lower-case letters, digits or dashes.';
  }
  const ownerName = form.ownerName.trim();
  if (ownerName.length < 2 || ownerName.length > 100)
    errors.ownerName = 'Enter the owner name (2 to 100 characters).';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.ownerEmail.trim()))
    errors.ownerEmail = 'Enter a valid e-mail address.';
  return errors;
}

/** The request body of POST /platform/v1/tenants. Region and time zone use the server defaults (IN, Asia/Kolkata). */
export function toProvisionBody(form: CreateTenantForm) {
  return {
    slug: form.slug,
    legalName: form.legalName.trim(),
    tenantType: form.tenantType,
    rolePreset: form.rolePreset,
    admin: { email: form.ownerEmail.trim().toLowerCase(), displayName: form.ownerName.trim() },
  };
}
