// "Edit details" on the lead page (API-LEAD-004): the rules, what is sent, and what the screen shows. Rendering is static (no
// browser here), so the dialog's panel is rendered without the dialog around it and the call is checked at the fetch.
// Synthetic data only.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../auth/supabase', () => ({
  getSupabase: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) },
  }),
}));
vi.mock('../../config', () => ({
  readConfig: () => ({ success: true, data: { VITE_API_BASE_URL: 'http://api.test' } }),
}));
vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return { ...actual, useMe: vi.fn() };
});

import * as useMeModule from '../../api/useMe';
import { updateLeadDetails } from './api';
import { leadActions } from './lead-actions';
import { editFieldFor, leadEditChanges, rebaseEditForm, toEditForm, validateLeadEdit } from './lead-edit';
import { LeadDetail } from './LeadDetail';
import { LeadEditPanel } from './LeadEditDialog';
import type { LeadResource } from './types';

const lead = (over: Partial<LeadResource> = {}): LeadResource => ({
  id: 'lead_x',
  branchId: 'br_pune',
  fullName: 'Synthetic Lead',
  mobileMasked: '+91 ****** 3210',
  emailMasked: 's***d@example.com',
  productCategory: 'PL',
  indicativeAmount: { amount: '300000.00', currency: 'INR' },
  pincode: '411001',
  preferredLanguage: 'MR',
  source: 'WALK_IN',
  subSource: null,
  campaign: null,
  utm: null,
  connectorId: null,
  referredAt: null,
  state: 'IN_PROGRESS',
  subStageId: null,
  ownerUserId: null,
  ownerQueueId: null,
  priority: 'MEDIUM',
  customerId: null,
  mergedIntoId: null,
  duplicateFlag: 'NONE',
  tags: [],
  nextFollowUpAt: null,
  contactAttempts: 1,
  qualMonthlyIncome: null,
  qualApplicantType: null,
  qualRequestedAmount: null,
  disqualificationReason: null,
  lockVersion: 3,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  ...over,
});

describe('TEST-LEAD-UI-EDIT rules', () => {
  it('TEST-LEAD-UI-EDIT-01 an untouched form sends nothing, and the saved e-mail is never put back into it', () => {
    const form = toEditForm(lead());
    expect(form.email).toBe('');
    expect(leadEditChanges(form, lead())).toEqual({});
    // the same amount written another way is not a change
    expect(leadEditChanges({ ...form, amount: '300000' }, lead())).toEqual({});
  });

  it('TEST-LEAD-UI-EDIT-02 only changed fields are sent, in the API shape, and the mobile number never is', () => {
    const form = {
      fullName: '  Corrected Name ',
      email: ' new@example.com ',
      pincode: '411045',
      amount: '450000',
      priority: 'HIGH' as const,
      preferredLanguage: 'HI',
    };
    expect(leadEditChanges(form, lead())).toEqual({
      fullName: 'Corrected Name',
      email: 'new@example.com',
      pincode: '411045',
      indicativeAmount: { amount: '450000.00', currency: 'INR' },
      priority: 'HIGH',
      preferredLanguage: 'HI',
    });
    expect(leadEditChanges({ ...toEditForm(lead()), priority: 'LOW' }, lead())).toEqual({ priority: 'LOW' });
  });

  it('TEST-LEAD-UI-EDIT-03 an emptied pincode, amount or language is cleared with null; an empty e-mail box keeps the e-mail', () => {
    const form = { ...toEditForm(lead()), pincode: '', amount: '', preferredLanguage: '', email: '' };
    expect(leadEditChanges(form, lead())).toEqual({
      pincode: null,
      indicativeAmount: null,
      preferredLanguage: null,
    });
  });

  it('TEST-LEAD-UI-EDIT-04 PAN, Aadhaar and account numbers are refused in the name, as on the create form', () => {
    for (const fullName of ['Lead ABCDE1234F', 'Lead 2345 6789 0123', 'Lead 123456789012']) {
      expect(validateLeadEdit({ ...toEditForm(lead()), fullName }, lead()).fullName).toBe(
        'Do not enter PAN, Aadhaar or account numbers here.',
      );
    }
  });

  it('TEST-LEAD-UI-EDIT-05 bad values are caught, and an old value that was not touched does not block another correction', () => {
    const bad = { ...toEditForm(lead()), fullName: 'A', email: 'nobody', pincode: '0123', amount: '0' };
    expect(Object.keys(validateLeadEdit(bad, lead())).sort()).toEqual([
      'amount',
      'email',
      'fullName',
      'pincode',
    ]);
    const old = lead({ fullName: 'A', pincode: '12' });
    expect(validateLeadEdit({ ...toEditForm(old), priority: 'HIGH' }, old)).toEqual({});
  });

  it('TEST-LEAD-UI-EDIT-06 after a conflict the user keeps their changes and takes the latest value everywhere else', () => {
    const before = lead();
    const latest = lead({
      fullName: 'Changed By Someone',
      priority: 'LOW',
      pincode: '411014',
      lockVersion: 4,
    });
    const mine = { ...toEditForm(before), pincode: '411045' };
    const rebased = rebaseEditForm(mine, before, latest);
    expect(rebased).toMatchObject({ fullName: 'Changed By Someone', priority: 'LOW', pincode: '411045' });
    expect(leadEditChanges(rebased, latest)).toEqual({ pincode: '411045' });
  });

  it('TEST-LEAD-UI-EDIT-07 API field details land on the dialog fields', () => {
    expect(editFieldFor('indicativeAmount.amount')).toBe('amount');
    expect(editFieldFor('fullName')).toBe('fullName');
    expect(editFieldFor('mobile')).toBeUndefined();
    expect(editFieldFor(undefined)).toBeUndefined();
  });

  it('TEST-LEAD-UI-EDIT-08 editing is offered with lead.update on a lead that is not converted, merged or archived', () => {
    const update = (code: string) => code === 'lead.update';
    for (const s of [
      'NEW',
      'CONTACT_ATTEMPTED',
      'IN_PROGRESS',
      'QUALIFIED',
      'DISQUALIFIED',
      'NOT_CONTACTABLE',
    ]) {
      expect(leadActions(s, update).edit).toBe(true);
    }
    for (const s of ['CONVERTED', 'MERGED', 'ARCHIVED']) expect(leadActions(s, () => true).edit).toBe(false);
    expect(leadActions('NEW', (code) => code === 'lead.read').edit).toBe(false);
  });
});

describe('TEST-LEAD-UI-EDIT what is sent', () => {
  const fetchMock = vi.fn();
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', etag: '"4"' },
    });

  it('TEST-LEAD-UI-EDIT-09 the save is a PATCH of the changes with the version seen as If-Match', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(json(200, lead({ priority: 'HIGH', lockVersion: 4 })));
    const saved = await updateLeadDetails('lead_x', { priority: 'HIGH' }, '"3"');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new URL(url).pathname).toBe('/v1/leads/lead_x');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ priority: 'HIGH' });
    expect(new Headers(init.headers).get('If-Match')).toBe('"3"');
    expect(saved.etag).toBe('"4"');
  });

  it('TEST-LEAD-UI-EDIT-10 a stale version reaches the dialog as 409 VERSION_CONFLICT', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(
      json(409, {
        error: {
          code: 'VERSION_CONFLICT',
          httpStatus: 409,
          message: 'Resource has been modified (ETag mismatch).',
          correlationId: 'c1',
          details: [],
          retryable: false,
        },
      }),
    );
    await expect(updateLeadDetails('lead_x', { priority: 'HIGH' }, '"2"')).rejects.toMatchObject({
      code: 'VERSION_CONFLICT',
      httpStatus: 409,
    });
  });
});

describe('TEST-LEAD-UI-EDIT screen', () => {
  const grant = (codes: string[]) =>
    vi.mocked(useMeModule.useMe).mockReturnValue({
      data: {
        id: 'usr_test',
        tenantId: 'ten_test',
        email: 'user@example.com',
        displayName: 'Test User',
        primaryBranchId: 'br_pune',
        queueIds: [],
        grants: codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] })),
        mfaVerifiedAt: null,
      },
      isLoading: false,
      isError: false,
    } as never);

  function render(ui: React.ReactElement, seed?: LeadResource) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    if (seed) qc.setQueryData(['lead', seed.id], { lead: seed, etag: `"${seed.lockVersion}"` });
    return renderToString(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/leads/lead_x']}>{ui}</MemoryRouter>
      </QueryClientProvider>,
    );
  }
  const page = (seed: LeadResource) =>
    render(
      <Routes>
        <Route path="/leads/:id" element={<LeadDetail />} />
      </Routes>,
      seed,
    );

  it('TEST-LEAD-UI-EDIT-11 the lead page offers Edit details only with lead.update', () => {
    grant(['lead.read', 'lead.update']);
    expect(page(lead())).toContain('data-testid="lead.action.edit"');
    expect(page(lead({ state: 'CONVERTED' }))).not.toContain('lead.action.edit');
    grant(['lead.read']);
    expect(page(lead())).not.toContain('lead.action.edit');
  });

  it('TEST-LEAD-UI-EDIT-12 the dialog has the saved details, an empty e-mail box, and no mobile field', () => {
    grant(['lead.read', 'lead.update']);
    const seen = lead();
    const html = render(
      <LeadEditPanel
        lead={seen}
        etag={'"3"'}
        onClose={() => {}}
        onSaved={() => {}}
        onReload={async () => undefined}
      />,
    );
    for (const id of [
      'fullName',
      'email',
      'pincode',
      'amount',
      'priority',
      'preferredLanguage',
      'cancel',
      'save',
    ]) {
      expect(html).toContain(`data-testid="lead.edit.${id}"`);
    }
    expect(html).toContain('value="Synthetic Lead"');
    expect(html).toContain('value="300000.00"');
    expect(html).toContain('Saved: s***d@example.com. Leave blank to keep it.');
    expect(html).not.toContain('Mobile');
    // nothing is changed yet, so there is nothing to save
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="lead\.edit\.save"/);
  });
});
