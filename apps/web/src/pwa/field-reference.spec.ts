// P3-02 the branch and connector lists the offline lead form picks from (owner: Dipanshu): only active entries, only id, code and name,
// kept per user, removed on sign-out, and anything unreadable is treated as nothing kept.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_FIELD_LEAD, checkLead, leadBody } from './field-forms';
import {
  EMPTY_REFERENCE,
  clearReferences,
  loadReference,
  saveReference,
  toReference,
} from './field-reference';

const A = { tenantId: 'ten_a', userId: 'usr_1' };
const B = { tenantId: 'ten_a', userId: 'usr_2' };

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('P3-02 lists kept for the offline lead form', () => {
  it('TEST-PWA-REF-001 only active branches and connectors are kept, and only their id, code and name', () => {
    const ref = toReference(
      [
        { id: 'br_1', code: 'MUM01', name: 'Mumbai Central', status: 'ACTIVE', pincode: '400001' } as never,
        { id: 'br_2', code: 'PUN01', name: 'Pune', status: 'INACTIVE' },
      ],
      [
        { id: 'con_1', legalName: 'Synthetic Partners LLP', status: 'ACTIVE', pan: 'ABCDE1234F' } as never,
        { id: 'con_2', legalName: 'Closed Partner', status: 'SUSPENDED' },
      ],
      new Date('2026-12-04T10:00:00Z'),
    );
    expect(ref).toEqual({
      branches: [{ id: 'br_1', code: 'MUM01', name: 'Mumbai Central' }],
      connectors: [{ id: 'con_1', name: 'Synthetic Partners LLP' }],
      savedAt: '2026-12-04T10:00:00.000Z',
    });
  });

  it('TEST-PWA-REF-002 each user has their own lists; sign-out removes every one; unreadable storage reads as nothing kept', () => {
    const ref = toReference([{ id: 'br_1', code: 'MUM01', name: 'Mumbai Central' }], []);
    saveReference(A, ref);
    expect(loadReference(A).branches).toHaveLength(1);
    expect(loadReference(B)).toEqual(EMPTY_REFERENCE);
    expect(loadReference(null)).toEqual(EMPTY_REFERENCE);
    localStorage.setItem('unrelated', 'kept');
    clearReferences();
    expect(loadReference(A)).toEqual(EMPTY_REFERENCE);
    expect(localStorage.getItem('unrelated')).toBe('kept');
    localStorage.setItem('dsa.field.reference.ten_a.usr_1', '{not json');
    expect(loadReference(A)).toEqual(EMPTY_REFERENCE);
  });

  it('TEST-PWA-REF-003 the offline lead sends every /leads/new field, and checks them by the same rules', () => {
    const lead = {
      ...EMPTY_FIELD_LEAD,
      fullName: 'Sunita Synthetic',
      mobile: '9800000001',
      branchId: 'br_1',
      source: 'REFERRAL',
      connectorId: 'con_1',
      priority: 'HIGH' as const,
      campaign: 'Diwali drive',
      consentPurpose: 'LOAN_PROCESSING',
      consentChannel: 'PHONE',
      evidenceRef: 'Call recording 17',
      consent: true,
    };
    expect(checkLead(lead)).toEqual({});
    expect(leadBody(lead)).toMatchObject({
      branchId: 'br_1',
      source: 'REFERRAL',
      subSource: 'FIELD_APP',
      campaign: 'Diwali drive',
      connectorId: 'con_1',
      priority: 'HIGH',
      consent: {
        purpose: 'LOAN_PROCESSING',
        noticeVersion: 'v1.0',
        channel: 'PHONE',
        evidenceRef: 'Call recording 17',
      },
    });
    // The online form's rules: notice version format, length limits, and no identity numbers in free text.
    expect(checkLead({ ...lead, noticeVersion: 'v 1' }).noticeVersion).toBeTruthy();
    expect(checkLead({ ...lead, campaign: 'x'.repeat(101) }).campaign).toBeTruthy();
    expect(checkLead({ ...lead, evidenceRef: 'PAN ABCDE1234F' }).evidenceRef).toBeTruthy();
    expect(checkLead({ ...lead, subSource: 'acct 004512345678' }).subSource).toBeTruthy();
    // A blank branch is the home branch: allowed, and left for the sync to fill.
    expect(checkLead({ ...lead, branchId: '' }).branchId).toBeUndefined();
    expect(leadBody({ ...lead, branchId: '' })).not.toHaveProperty('branchId');
  });
});
