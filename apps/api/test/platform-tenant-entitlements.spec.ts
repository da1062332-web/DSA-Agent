import { GATED_MODULES } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { toTenantSummary } from '../src/modules/platform-admin/platform-store';

const baseRow = (entitlements: unknown) => ({
  id: 'ten_01',
  slug: 'qloax',
  legal_name: 'Qloax Finserv',
  tenant_type: 'DSA_ORG',
  data_region: 'IN',
  timezone: 'Asia/Kolkata',
  status: 'ACTIVE',
  created_at: '2026-10-01T00:00:00.000Z',
  created_by: 'usr_owner',
  active_users: 11,
  entitlements,
});

describe('Platform tenant summary entitlements mapping', () => {
  it('returns all gated modules enabled by default when tenant.entitlements is empty or unset', () => {
    expect(toTenantSummary(baseRow({})).entitlements).toEqual([...GATED_MODULES]);
    expect(toTenantSummary(baseRow(null)).entitlements).toEqual([...GATED_MODULES]);
    expect(toTenantSummary(baseRow({ 'MOD-CON': true, 'MOD-CPT': true })).entitlements).toEqual([
      ...GATED_MODULES,
    ]);
  });

  it('omits only modules explicitly set to false', () => {
    const summary = toTenantSummary(baseRow({ 'MOD-WFA': false, 'MOD-API': false, 'MOD-CON': true }));
    expect(summary.entitlements).not.toContain('MOD-WFA');
    expect(summary.entitlements).not.toContain('MOD-API');
    expect(summary.entitlements).toContain('MOD-CON');
    expect(summary.entitlements).toHaveLength(GATED_MODULES.length - 2);
  });
});
