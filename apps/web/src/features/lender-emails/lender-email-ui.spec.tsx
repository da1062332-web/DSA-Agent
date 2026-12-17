// F-05 and F-03 screens, rendered to a string with the query cache already filled (no network): the lender's email rule card, the lender email
// review queue, and the owner's Home card of agreements ending soon. Synthetic values only.
import { LENDER_CASE_STATUSES, type InboundLenderEmail, type LenderEmailRule } from '@dsa/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '../../api/useMe';

const me = vi.hoisted(() => ({ grants: [] as { code: string; scope: string; branchIds: string[] }[] }));
vi.mock('../../api/useMe', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useMe: () => ({ data: { id: 'usr_me', tenantId: 'ten_demo_01', grants: me.grants } as Me }),
}));
vi.mock('../../auth/supabase', () => ({
  getSupabase: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) } }),
}));
vi.mock('../../config', () => ({
  readConfig: () => ({ success: true, data: { VITE_API_BASE_URL: 'http://api.test' } }),
}));

import { LenderEmailRuleCard } from '../lenders/LenderEmailRuleCard';
import { ExpiringAgreementsCard } from '../lenders/ExpiringAgreementsCard';
import { LenderCasePicker, takesEmails } from './EmailCase';
import { LenderEmailsPage } from './LenderEmailsPage';

const grant = (...codes: string[]) => codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] }));
const rule: LenderEmailRule = {
  id: 'ler_01HQ7A00000000000000000R01',
  lenderId: 'lnd_1',
  senderDomain: 'lenderx.example.com',
  subjectContains: null,
  referencePattern: '\\b(LX-\\d+)\\b',
  statusWords: { sanctioned: 'SANCTIONED' },
  automatic: true,
  active: true,
  version: 0,
  updatedAt: '2026-12-08T00:00:00.000Z',
};
const email: InboundLenderEmail = {
  id: 'lme_01HQ7A00000000000000000E01',
  messageId: '<m1@lenderx.example.com>',
  senderDomain: 'lenderx.example.com',
  receivedAt: '2026-12-08T05:00:00.000Z',
  lenderId: 'lnd_1',
  lenderName: 'Banking partner X Synthetic',
  ruleId: rule.id,
  parsedReference: null,
  parsedStatus: 'QUERY_RAISED',
  matchedCaseId: null,
  senderVerified: false,
  simulated: false,
  excerpt: 'Your file has a query raised | mobile ******3210',
  state: 'PENDING',
  outcome: 'NO_REFERENCE',
  appliedStatus: null,
  resolvedBy: null,
  resolvedAt: null,
  version: 0,
};

function render(node: ReactNode, fill: (qc: QueryClient) => void) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  fill(qc);
  return renderToString(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  me.grants = [];
});

describe('F-05 banking partner email screens', () => {
  it('TEST-LEM-UI-01 the rule card shows how the banking partner is read, and offers editing only to integration.manage', () => {
    me.grants = grant('integration.read');
    const html = render(<LenderEmailRuleCard lenderId="lnd_1" />, (qc) =>
      qc.setQueryData(['lender-email-rule', 'lnd_1'], rule),
    );
    expect(html).toContain('lenderx.example.com');
    expect(html).toContain('Approved');
    expect(html).toContain('Applied automatically when confident');
    expect(html).not.toContain('data-testid="lender.emailRule.edit"');

    me.grants = grant('integration.manage');
    const manage = render(<LenderEmailRuleCard lenderId="lnd_1" />, (qc) =>
      qc.setQueryData(['lender-email-rule', 'lnd_1'], rule),
    );
    expect(manage).toContain('data-testid="lender.emailRule.edit"');
  });

  it('TEST-LEM-UI-02 without integration.read the rule card is not drawn at all', () => {
    me.grants = grant('lender.read');
    const html = render(<LenderEmailRuleCard lenderId="lnd_1" />, (qc) =>
      qc.setQueryData(['lender-email-rule', 'lnd_1'], rule),
    );
    expect(html).not.toContain('lender.emailRule');
  });

  it('TEST-LEM-UI-03 the queue shows the masked excerpt and why the email waits, with Accept and Reject for lender_case.update_status', () => {
    me.grants = grant('lender_case.update_status');
    const fill = (qc: QueryClient) =>
      qc.setQueryData(['lender-emails', 'PENDING'], {
        pages: [{ data: [email], meta: { nextCursor: null, limit: 50 } }],
        pageParams: [null],
      });
    const html = render(<LenderEmailsPage />, fill);
    expect(html).toContain('Banking partner X Synthetic');
    expect(html).toContain('******3210');
    expect(html).toContain('No banking partner reference found');
    // Whether DKIM proved the sender is on every row.
    expect(html).toContain('Sender not verified');
    expect(html).toContain(`lenderEmails.accept.${email.id}`);
    expect(html).toContain(`lenderEmails.reject.${email.id}`);
    // No integration permission: the inbox set-up is not shown.
    expect(html).not.toContain('lenderEmails.inbox');

    me.grants = grant('integration.read');
    const readOnly = render(<LenderEmailsPage />, fill);
    expect(readOnly).not.toContain(`lenderEmails.accept.${email.id}`);
  });
});

describe('F-05 email service state', () => {
  const state = (body: unknown) => (qc: QueryClient) => qc.setQueryData(['lender-email', 'status'], body);

  it('TEST-LEM-UI-06 a reviewer is told whether emails can arrive, and who can set it up', () => {
    me.grants = grant('lender_case.update_status');
    const none = render(
      <LenderEmailsPage />,
      state({ configured: false, active: false, lastReceivedAt: null }),
    );
    expect(none).toContain('not set up');
    expect(none).toContain('Ask your Owner to set it up.');
    const off = render(
      <LenderEmailsPage />,
      state({ configured: true, active: false, lastReceivedAt: null }),
    );
    expect(off).toContain('Email service: off.');
    const quiet = render(
      <LenderEmailsPage />,
      state({ configured: true, active: true, lastReceivedAt: null }),
    );
    expect(quiet).toContain('no email has arrived yet');
    const working = render(
      <LenderEmailsPage />,
      state({ configured: true, active: true, lastReceivedAt: '2026-12-08T05:00:00.000Z' }),
    );
    expect(working).toContain('Last email received');
  });

  it('TEST-LEM-UI-07 the owner sees the full inbound address to copy', () => {
    me.grants = grant('integration.manage');
    const html = render(<LenderEmailsPage />, (qc) =>
      qc.setQueryData(['lender-email', 'inbox'], {
        configured: true,
        active: true,
        inboundPath: '/public/v1/lender-email/inbound/le_synthetic',
        secretHint: 'ab12',
        version: 0,
      }),
    );
    expect(html).toContain('http://api.test/public/v1/lender-email/inbound/le_synthetic');
    expect(html).toContain('data-testid="lenderEmails.inbox.path.copy"');
    expect(html).not.toContain('lenderEmails.inbox.localWarning');
  });
});

describe('F-05 whose loan file an email is about', () => {
  const APP = 'app_01HQ7A0000000000000QXTPV69S';
  const CASE = 'lcs_01HQ7A00000000000000000C01';
  const lenderCase = {
    id: CASE,
    applicationId: APP,
    lenderId: 'lnd_1',
    status: 'SUBMITTED',
    lenderReference: null,
  };

  it('TEST-LEM-UI-08 a matched email names the customer and the application, beside the link to the case', () => {
    me.grants = grant('lender_case.update_status');
    const html = render(<LenderEmailsPage />, (qc) => {
      qc.setQueryData(['lender-emails', 'PENDING'], {
        pages: [{ data: [{ ...email, matchedCaseId: CASE }], meta: { nextCursor: null, limit: 50 } }],
        pageParams: [null],
      });
      qc.setQueryData(['lender-case', CASE], { case: lenderCase });
      qc.setQueryData([`/v1/applications/${APP}`], { id: APP, customerId: 'cust_1', productCategory: 'PL' });
      qc.setQueryData(['/v1/customers', undefined], [{ id: 'cust_1', fullName: 'Asha Synthetic' }]);
    });
    expect(html).toContain('Asha Synthetic');
    expect(html).toContain('APP-QXTPV69S');
    expect(html).toContain(`href="/lender-cases/${CASE}"`);
  });

  it('TEST-LEM-UI-09 the accept box shows the chosen loan file by customer and application, not by its raw ID', () => {
    const html = render(
      <LenderCasePicker lenderId="lnd_1" value={CASE} onChange={() => undefined} />,
      (qc) => {
        qc.setQueryData(['lender-cases', 'of-lender', 'lnd_1'], [lenderCase]);
        qc.setQueryData(
          ['/v1/applications', 'lookup', {}],
          [{ id: APP, customerId: 'cust_1', productCategory: 'PL' }],
        );
        qc.setQueryData(['/v1/customers', 'lookup', {}], [{ id: 'cust_1', fullName: 'Asha Synthetic' }]);
      },
    );
    expect(html).toContain('value="Asha Synthetic · PL · APP-QXTPV69S"');
    expect(html).not.toContain(CASE);
  });

  it('TEST-LEM-UI-10 only cases an email can still move are offered', () => {
    const offered = LENDER_CASE_STATUSES.filter((status) => takesEmails({ status }));
    expect(offered).toEqual(['SUBMITTED', 'UNDER_PROCESSING', 'QUERY_RAISED', 'QUERY_RESPONDED']);
  });
});

describe('F-03 owner Home card', () => {
  it('TEST-EMPEXP-UI-04 the card lists each agreement ending soon with its banking partner, end date and badge', () => {
    const in5 = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000 + 6 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const html = render(<ExpiringAgreementsCard />, (qc) =>
      qc.setQueryData(['empanelments', 'expiring', 60], {
        data: [
          {
            id: 'emp_1',
            lenderId: 'lnd_1',
            lenderName: 'HDFC Synthetic',
            dsaCode: 'DSA-HDFC-01',
            validTo: in5,
            daysLeft: 5,
          },
        ],
      }),
    );
    expect(html).toContain('HDFC Synthetic');
    expect(html).toContain('DSA-HDFC-01');
    expect(html).toContain(in5);
    expect(html).toMatch(/Expires in \d+ days/);
    expect(html).toContain('href="/lenders/lnd_1"');
  });

  it('TEST-EMPEXP-UI-05 with nothing ending soon the card says so', () => {
    const html = render(<ExpiringAgreementsCard />, (qc) =>
      qc.setQueryData(['empanelments', 'expiring', 60], { data: [] }),
    );
    expect(html).toContain('No agreement ends in the next 60 days.');
  });
});

describe('F-05 simulate an email', () => {
  const queue = (rows: InboundLenderEmail[]) => (qc: QueryClient) =>
    qc.setQueryData(['lender-emails', 'PENDING'], {
      pages: [{ data: rows, meta: { nextCursor: null, limit: 50 } }],
      pageParams: [null],
    });

  it('TEST-LEM-UI-12 the simulate panel is offered to integration.manage only, ready to send', () => {
    me.grants = grant('integration.manage');
    const html = render(<LenderEmailsPage />, queue([]));
    expect(html).toContain('data-testid="lenderEmails.simulate"');
    expect(html).toContain('data-testid="lenderEmails.simulate.send"');
    // Filled in, so the first click produces a meaningful row for someone who does not know what to type.
    expect(html).toContain('testbank@gmail.com');
    expect(html).toContain('HDFC-1007 logged in');
    // It says plainly what a test email can and cannot do.
    expect(html).toContain('never counted as verified');

    // A reviewer may work the queue but may not post a made-up email into it.
    me.grants = grant('lender_case.update_status');
    const reviewer = render(<LenderEmailsPage />, queue([]));
    expect(reviewer).not.toContain('lenderEmails.simulate');
  });

  it('TEST-LEM-UI-13 a simulated email is marked in the queue; a delivered one is not', () => {
    me.grants = grant('lender_case.update_status');
    const delivered = render(<LenderEmailsPage />, queue([email]));
    expect(delivered).not.toContain(`lenderEmails.simulated.${email.id}`);

    const madeUp = render(<LenderEmailsPage />, queue([{ ...email, simulated: true }]));
    expect(madeUp).toContain(`lenderEmails.simulated.${email.id}`);
    expect(madeUp).toContain('Simulated');
  });
});
