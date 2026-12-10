// P3-02 a half-typed lead survives the switch to field mode (owner: Dipanshu): the field form takes email and preferred language, the
// lead typed on /leads/new starts the field form (never its consent), only for the same user and only when the switch came from that
// page, and "Back to CRM" fills /leads/new with it again.
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as AuthModule from '../auth/AuthProvider';
import * as MeModule from '../api/useMe';
import { LeadCreate } from '../features/leads/LeadCreate';
import { FieldPage } from './FieldPage';
import { EMPTY_FIELD_LEAD, checkLead, leadBody, type FieldLeadForm } from './field-forms';
import {
  clearLeadDraft,
  draftFromFieldLead,
  fieldLeadFromDraft,
  holdLeadDraft,
  peekLeadDraft,
  type LeadDraft,
} from './lead-draft';

vi.mock('../auth/AuthProvider', async () => {
  const actual = await vi.importActual<typeof AuthModule>('../auth/AuthProvider');
  return { ...actual, useAuth: vi.fn(), useOptionalAuth: vi.fn() };
});
vi.mock('../api/useMe', async () => {
  const actual = await vi.importActual<typeof MeModule>('../api/useMe');
  return { ...actual, useMe: vi.fn() };
});
vi.mock('../shell/MasterPicker', () => ({
  PincodeField: () => null,
  usePincodeStatus: () => ({ status: 'empty', value: null }),
  pincodeProblem: () => null,
}));
vi.mock('../features/admin/components', () => ({ BranchSelect: () => null, ConnectorSelect: () => null }));

const USER = 'usr_field_draft_1';
const { consent: _c, ...emptyDraft } = EMPTY_FIELD_LEAD;
const draft: LeadDraft = {
  ...emptyDraft,
  fullName: 'Kavya Synthetic',
  mobile: '9800000002',
  email: 'kavya@example.com',
  pincode: '411002',
  amount: '250000',
  productCategory: 'BL',
  preferredLanguage: 'MR',
  branchId: 'br_pune_02',
  priority: 'HIGH',
  source: 'REFERRAL',
  subSource: '',
  campaign: 'Diwali drive',
  connectorId: 'con_synthetic_1',
  consentPurpose: 'LOAN_PROCESSING',
  consentChannel: 'PHONE',
  evidenceRef: 'Call recording 17',
};
const lead: FieldLeadForm = {
  ...EMPTY_FIELD_LEAD,
  fullName: 'Kavya Synthetic',
  mobile: '9800000002',
  consent: true,
};

describe('P3-02 the lead being typed carries over to field mode', () => {
  beforeEach(() => {
    clearLeadDraft();
    const session = { user: { id: USER, app_metadata: { tenant_id: 'ten_field_1' } } } as never;
    vi.mocked(AuthModule.useAuth).mockReturnValue({ session } as never);
    vi.mocked(AuthModule.useOptionalAuth).mockReturnValue({ session } as never);
    vi.mocked(MeModule.useMe).mockReturnValue({ data: undefined, isPending: true } as never);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('TEST-PWA-DRAFT-001 the field lead takes email and preferred language, checks the email, and sends both', () => {
    expect(checkLead({ ...lead, email: 'not-an-email' }).email).toBeTruthy();
    expect(checkLead({ ...lead, email: 'kavya@example.com', preferredLanguage: 'MR' })).toEqual({});
    const body = leadBody({ ...lead, email: ' kavya@example.com ', preferredLanguage: 'MR' });
    expect(body).toMatchObject({ email: 'kavya@example.com', preferredLanguage: 'MR' });
    expect(body).not.toHaveProperty('branchId');
    expect(leadBody(lead)).toMatchObject({ email: null, preferredLanguage: null });
    // A branch chosen on /leads/new is kept; the sync only fills the home branch when there is none.
    expect(leadBody({ ...lead, branchId: 'br_pune_02' })).toMatchObject({ branchId: 'br_pune_02' });
  });

  it('TEST-PWA-DRAFT-002 the draft starts the field form only for its own user and only after a switch from /leads/new; never its consent', () => {
    holdLeadDraft(USER, draft);
    const carried = fieldLeadFromDraft(USER, '/leads/new');
    // Every field comes across (source, connector, priority and the consent details too), except the consent tick itself.
    expect(carried).toEqual({ ...draft, consent: false });
    expect(fieldLeadFromDraft(USER, '/leads/new?x=1')).not.toBeNull();
    expect(fieldLeadFromDraft(USER, '/tasks')).toBeNull();
    expect(fieldLeadFromDraft(USER, undefined)).toBeNull();
    expect(fieldLeadFromDraft('usr_someone_else', '/leads/new')).toBeNull();
    expect(draftFromFieldLead(carried!)).toEqual(draft);
    // A blank form, or no user, keeps nothing.
    holdLeadDraft(USER, {
      ...draft,
      fullName: '',
      mobile: '',
      email: '',
      pincode: '',
      amount: '',
      preferredLanguage: '',
    });
    expect(peekLeadDraft(USER)).toBeNull();
    holdLeadDraft(undefined, draft);
    expect(peekLeadDraft(USER)).toBeNull();
  });

  it('TEST-PWA-DRAFT-003 field mode reached from /leads/new shows the carried lead, ready for consent', () => {
    holdLeadDraft(USER, draft);
    vi.stubGlobal('navigator', { onLine: false });
    const html = renderToString(
      <MemoryRouter initialEntries={[{ pathname: '/field', state: { from: '/leads/new' } }]}>
        <FieldPage />
      </MemoryRouter>,
    );
    expect(html).toContain('data-testid="field.lead.carried"');
    expect(html).toContain('value="Kavya Synthetic"');
    expect(html).toContain('value="kavya@example.com"');
    expect(html).toContain('data-testid="field.lead.preferredLanguage"');
  });

  it('TEST-PWA-DRAFT-004 /leads/new is filled again only when coming back from field mode; opened normally it starts empty', () => {
    holdLeadDraft(USER, draft);
    const back = renderToString(
      <MemoryRouter initialEntries={[{ pathname: '/leads/new', state: { fromField: true } }]}>
        <LeadCreate />
      </MemoryRouter>,
    );
    expect(back).toContain('value="Kavya Synthetic"');
    expect(back).toContain('value="9800000002"');

    const fresh = renderToString(
      <MemoryRouter initialEntries={['/leads/new']}>
        <LeadCreate />
      </MemoryRouter>,
    );
    expect(fresh).not.toContain('Kavya Synthetic');
    expect(peekLeadDraft(USER)).toBeNull(); // an old draft is dropped when a new lead is started
  });
});
