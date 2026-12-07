// P3-02 field mode (owner: Dipanshu): the form rules and request bodies, photo sizing, the sync bar sentence, the push helpers, and
// the page rendered for a signed-in user and for nobody.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import * as AuthModule from '../auth/AuthProvider';
import { photoName, targetSize } from './compress-image';
import { FieldPage } from './FieldPage';
import {
  activityBody,
  checkActivity,
  checkLead,
  EMPTY_FIELD_LEAD,
  leadBody,
  leadFormFromBody,
  subjectTypeOf,
  type FieldActivityForm,
  type FieldLeadForm,
} from './field-forms';
import type { QueueItem } from './offline-queue';
import { pushSupport, vapidKeyBytes } from './push';
import { ownerOf } from './runtime';
import { syncBarText } from './SyncStatusBar';

vi.mock('../auth/AuthProvider', async () => {
  const actual = await vi.importActual<typeof AuthModule>('../auth/AuthProvider');
  return { ...actual, useAuth: vi.fn(), useOptionalAuth: vi.fn() };
});

const lead: FieldLeadForm = {
  ...EMPTY_FIELD_LEAD,
  fullName: 'Sunita Synthetic',
  mobile: '9800000001',
  productCategory: 'PL',
  amount: '300000',
  pincode: '411001',
  consent: true,
};
const activity: FieldActivityForm = {
  subject: 'lead_01JSYNTHETIC0000000000000',
  kind: 'CALL',
  outcome: 'CONNECTED',
  occurredAt: '2026-11-30T10:30',
  minutes: '5',
  note: 'Asked for salary slips.',
};
const NOW = new Date('2026-11-30T12:00:00+05:30');

describe('P3-02 field forms', () => {
  it('TEST-PWA-FIELD-001 a lead needs a name, a valid mobile and the customer consent; the body is what POST /v1/leads takes', () => {
    expect(checkLead(lead)).toEqual({});
    expect(
      Object.keys(checkLead({ ...lead, fullName: 'S', mobile: '12345', consent: false })).sort(),
    ).toEqual(['consent', 'fullName', 'mobile']);
    expect(checkLead({ ...lead, pincode: '0110' }).pincode).toBeTruthy();
    expect(checkLead({ ...lead, fullName: 'ABCDE1234F' }).fullName).toMatch(/PAN/);
    expect(leadBody(lead)).toEqual({
      fullName: 'Sunita Synthetic',
      mobile: '9800000001',
      productCategory: 'PL',
      indicativeAmount: { amount: '300000.00', currency: 'INR' },
      pincode: '411001',
      email: null,
      preferredLanguage: null,
      source: 'WALK_IN',
      subSource: 'FIELD_APP',
      campaign: null,
      connectorId: null,
      priority: 'MEDIUM',
      consent: { purpose: 'CONTACT', noticeVersion: 'v1.0', channel: 'IN_PERSON', evidenceRef: null },
    });
    expect(leadBody(lead)).not.toHaveProperty('branchId'); // filled at send time from the home branch
  });

  it('TEST-PWA-FIELD-002 an activity needs a subject, an outcome for a call, a time not in the future, and a note with no S3 data', () => {
    expect(checkActivity(activity, NOW)).toEqual({});
    expect(checkActivity({ ...activity, subject: 'Sunita' }, NOW).subject).toBeTruthy();
    expect(checkActivity({ ...activity, outcome: '' }, NOW).outcome).toBeTruthy();
    expect(checkActivity({ ...activity, kind: 'VISIT', outcome: '' }, NOW).outcome).toBeUndefined();
    expect(checkActivity({ ...activity, occurredAt: '2026-12-01T10:00' }, NOW).occurredAt).toMatch(/future/);
    expect(checkActivity({ ...activity, note: 'PAN ABCDE1234F' }, NOW).note).toMatch(/PAN/);
    expect(checkActivity({ ...activity, note: 'a/c 123456789012' }, NOW).note).toBeTruthy();
    expect(subjectTypeOf('cust_01JSYNTHETIC')).toBe('CUSTOMER');
    expect(subjectTypeOf('app_01JSYNTHETIC')).toBe('LOAN_APPLICATION');
    expect(subjectTypeOf('usr_01JSYNTHETIC')).toBeNull();
  });

  it('TEST-PWA-FIELD-003 the activity body names its subject, or waits on a lead saved on the phone', () => {
    const typed = activityBody(activity);
    expect(typed.dependsOn).toBeNull();
    expect(typed.body).toMatchObject({
      kind: 'CALL',
      subjectType: 'LEAD',
      subjectId: activity.subject,
      outcomeCode: 'CONNECTED',
      durationSeconds: 300,
      note: 'Asked for salary slips.',
    });
    expect(String(typed.body.occurredAt)).toMatch(/Z$/);
    const queued = activityBody({ ...activity, subject: 'queued:q_1', kind: 'VISIT' });
    expect(queued.dependsOn).toBe('q_1');
    expect(queued.body).not.toHaveProperty('subjectId');
    expect(queued.body.outcomeCode).toBeNull();
  });
});

describe('P3-02 helpers', () => {
  it('TEST-PWA-FIELD-004 photos shrink to 2000 px on the long side and are never enlarged; the name carries no personal data', () => {
    expect(targetSize(4000, 3000)).toEqual({ width: 2000, height: 1500 });
    expect(targetSize(3000, 4000)).toEqual({ width: 1500, height: 2000 });
    expect(targetSize(800, 600)).toEqual({ width: 800, height: 600 });
    expect(photoName(new Date(2026, 10, 30, 15, 4, 5))).toBe('photo-20261130-150405.jpg');
  });

  it('TEST-PWA-FIELD-005 the sync bar: offline with waiting items, sending, failures first, and silence when all is sent', () => {
    const failed = [{ id: 'q1' } as QueueItem];
    expect(syncBarText({ online: false, syncing: false, waiting: 1, failed: [] })).toEqual({
      severity: 'warning',
      text: 'Offline · 1 waiting — will send when signal returns',
    });
    expect(syncBarText({ online: true, syncing: true, waiting: 2, failed: [] })?.text).toBe(
      'Sending · 2 waiting',
    );
    expect(syncBarText({ online: true, syncing: false, waiting: 1, failed })).toEqual({
      severity: 'error',
      text: '1 could not be saved · 1 waiting',
    });
    expect(syncBarText({ online: true, syncing: false, waiting: 0, failed: [] })).toBeNull();
  });

  it('TEST-PWA-FIELD-006 push: the VAPID key decodes to 65 bytes; iPhone outside the home screen is told to install first', () => {
    const key = 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM';
    expect(vapidKeyBytes(key).length).toBe(65);
    const iphone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' } as Navigator;
    expect(pushSupport({ navigator: iphone, matchMedia: () => ({ matches: false }) as MediaQueryList })).toBe(
      'NEEDS_INSTALL',
    );
    const android = { userAgent: 'Android', serviceWorker: {} } as unknown as Navigator;
    expect(pushSupport({ navigator: android, PushManager: {}, Notification: {} })).toBe('SUPPORTED');
  });

  it('TEST-PWA-FIELD-007 the queue owner comes from the session token, never from input', () => {
    const session = { user: { id: 'usr_rm', app_metadata: { tenant_id: 'ten_a' } } } as never;
    expect(ownerOf(session)).toEqual({ userId: 'usr_rm', tenantId: 'ten_a' });
    expect(ownerOf({ user: { id: 'usr_rm', app_metadata: {} } } as never)).toBeNull();
    expect(ownerOf(null)).toBeNull();
  });
});

describe('P3-02 field page', () => {
  const render = () =>
    renderToString(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <FieldPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  const signedIn = (session: unknown) => {
    const auth = { session, aal: undefined, recovering: false } as unknown as ReturnType<
      typeof AuthModule.useAuth
    >;
    vi.mocked(AuthModule.useAuth).mockReturnValue(auth);
    vi.mocked(AuthModule.useOptionalAuth).mockReturnValue(auth);
  };

  it('TEST-PWA-FIELD-008 signed in, it shows the new lead form with every field and the switch to the CRM', () => {
    signedIn({ user: { id: 'usr_rm', app_metadata: { tenant_id: 'ten_a' } } });
    const html = render();
    for (const id of [
      'field',
      'field.network',
      'field.openCrm',
      'field.tab.lead',
      'field.tab.activity',
      'field.lead.save',
    ]) {
      expect(html, id).toContain(`data-testid="${id}"`);
    }
    // Every field of /leads/new (the connector shows once the phone has a connector list).
    for (const id of [
      'fullName',
      'mobile',
      'email',
      'pincode',
      'preferredLanguage',
      'productCategory',
      'amount',
      'priority',
      'branch',
      'source',
      'subSource',
      'campaign',
      'consentPurpose',
      'noticeVersion',
      'consentChannel',
      'evidenceRef',
      'consent',
    ])
      expect(html, id).toContain(`data-testid="field.lead.${id}"`);
    expect(html).toContain('The customer gave this consent (Contact, In person)');
  });

  it('TEST-PWA-FIELD-010 no empty box when push is not set up, and the branch reads "My home branch" until another is chosen', () => {
    signedIn({ user: { id: 'usr_rm', app_metadata: { tenant_id: 'ten_a' } } });
    const html = render();
    // Push config has not answered (or push is off): the only outlined card is the form's.
    expect(html.match(/MuiPaper-outlined/g) ?? []).toHaveLength(1);
    expect(html).not.toContain('data-testid="pwa.push');
    const branch = html.slice(html.indexOf('Branch'), html.indexOf('data-testid="field.lead.branch"'));
    expect(branch).toContain('My home branch');
  });

  it('TEST-PWA-FIELD-009 signed out, it renders no form (the router sends the user to the login page)', () => {
    signedIn(null);
    expect(render()).not.toContain('data-testid="field"');
  });
});

describe('P3-02 correcting a saved lead', () => {
  it('TEST-PWA-FIELD-020 a saved body fills the form again and builds the same request', () => {
    const full: FieldLeadForm = {
      ...lead,
      email: 'sunita@example.com',
      preferredLanguage: 'MR',
      priority: 'HIGH',
      branchId: 'br_pune_01',
      campaign: 'Synthetic campaign',
      connectorId: 'con_1',
      evidenceRef: 'form 12',
    };
    for (const form of [lead, full]) {
      const body = leadBody(form);
      expect(leadBody(leadFormFromBody(body))).toEqual(body);
      expect(checkLead(leadFormFromBody(body))).toEqual({});
    }
  });
});
