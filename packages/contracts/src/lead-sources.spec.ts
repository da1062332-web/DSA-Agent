// TEST-LSC-CTR: the lead-source connector contracts (task P4-02).
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LEAD_FIELD_MAPPINGS,
  LEAD_SOURCE_FOR_PROVIDER,
  LEAD_SOURCE_PROVIDERS,
  LeadFieldMappingSchema,
  LeadSourceConnectorCreateSchema,
  LeadSourceConnectorPatchSchema,
} from './lead-sources';

const base = {
  name: 'Facebook Pune PL',
  provider: 'GOOGLE_ADS' as const,
  branchId: 'br_mum01',
  noticeVersion: 'GADS-2026-10',
  fieldMapping: DEFAULT_LEAD_FIELD_MAPPINGS.GOOGLE_ADS,
};

describe('TEST-LSC-CTR lead-source contracts', () => {
  it('TEST-LSC-CTR-01 every default mapping is valid, and every provider makes a lead source', () => {
    for (const p of LEAD_SOURCE_PROVIDERS) {
      expect(LeadFieldMappingSchema.safeParse(DEFAULT_LEAD_FIELD_MAPPINGS[p]).success, p).toBe(true);
      expect(LEAD_SOURCE_FOR_PROVIDER[p]).toBeTruthy();
    }
  });

  it('TEST-LSC-CTR-02 a mapping needs a mobile and a name, and maps each provider field once', () => {
    expect(LeadFieldMappingSchema.safeParse([{ sourceField: 'name', target: 'fullName' }]).success).toBe(
      false,
    );
    expect(LeadFieldMappingSchema.safeParse([{ sourceField: 'm', target: 'mobile' }]).success).toBe(false);
    expect(
      LeadFieldMappingSchema.safeParse([
        { sourceField: 'm', target: 'mobile' },
        { sourceField: 'M', target: 'fullName' },
      ]).success,
    ).toBe(false);
    expect(
      LeadFieldMappingSchema.safeParse([
        { sourceField: 'mobile', target: 'mobile' },
        { sourceField: 'first', target: 'firstName' },
      ]).success,
    ).toBe(true);
  });

  it('TEST-LSC-CTR-03 Facebook needs the app secret; other providers may leave it out; a PAN in the name is refused', () => {
    expect(LeadSourceConnectorCreateSchema.safeParse(base).success).toBe(true);
    expect(LeadSourceConnectorCreateSchema.safeParse({ ...base, provider: 'FACEBOOK' }).success).toBe(false);
    expect(
      LeadSourceConnectorCreateSchema.safeParse({
        ...base,
        provider: 'FACEBOOK',
        secret: 'fb_app_secret_0123456789',
      }).success,
    ).toBe(true);
    expect(LeadSourceConnectorCreateSchema.safeParse({ ...base, name: 'ABCDE1234F leads' }).success).toBe(
      false,
    );
    expect(LeadSourceConnectorCreateSchema.safeParse({ ...base, tenantId: 'x' }).success).toBe(false);
  });

  it('TEST-LSC-CTR-04 a patch must change something and never takes a secret or provider', () => {
    expect(LeadSourceConnectorPatchSchema.safeParse({}).success).toBe(false);
    expect(LeadSourceConnectorPatchSchema.safeParse({ active: false }).success).toBe(true);
    expect(LeadSourceConnectorPatchSchema.safeParse({ secret: 'abcdefghijklmnop' }).success).toBe(false);
    expect(LeadSourceConnectorPatchSchema.safeParse({ provider: 'FACEBOOK' }).success).toBe(false);
  });
});
