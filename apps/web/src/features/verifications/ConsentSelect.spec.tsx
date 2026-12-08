// apps/web/src/features/verifications/ConsentSelect.spec.tsx — DEF-26: what the consent picker shows in each state. The consents are put in
// the query cache first, so nothing is fetched. Synthetic ids only.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { ConsentResource } from '../customers/types';
import { ConsentSelect, type ConsentSelectProps } from './ConsentSelect';

const CUSTOMER = 'cust_01M908DG9HT9V9GCSG2RH0MXMX';
const CONSENT = 'cnst_01M909Y5Q3BBTA16SQYBX8VR78';
const consent = (over: Partial<ConsentResource> = {}): ConsentResource => ({
  id: CONSENT,
  tenantId: 'ten_demo_01',
  subjectType: 'CUSTOMER',
  subjectId: CUSTOMER,
  purpose: 'VERIFICATION_CHECK',
  purposeTarget: 'QA Test Agency',
  noticeVersion: 'V1.0',
  channel: 'IN_PERSON',
  evidenceRef: null,
  capturedBy: 'usr_demo_01',
  capturedAt: '2026-12-04T10:00:00.000Z',
  status: 'ACTIVE',
  withdrawnAt: null,
  withdrawnBy: null,
  withdrawalReason: null,
  expiresAt: null,
  createdAt: '2026-12-04T10:00:00.000Z',
  ...over,
});

function render(props: Partial<ConsentSelectProps>, cached?: ConsentResource[], router = true) {
  const client = new QueryClient();
  if (cached) client.setQueryData(['customer-consents', CUSTOMER], cached);
  const select = (
    <ConsentSelect
      subjectType="CUSTOMER"
      subjectId=""
      value=""
      onChange={() => {}}
      testId="t.consent"
      {...props}
    />
  );
  return renderToString(
    <QueryClientProvider client={client}>
      {router ? <MemoryRouter>{select}</MemoryRouter> : select}
    </QueryClientProvider>,
  );
}

describe('DEF-26 the consent picker', () => {
  it('TEST-VER-CONSENT-010 before a whole id is there it asks for the id first, and no consent id has to be typed', () => {
    const html = render({ subjectId: 'cust_01M9' });
    expect(html).toContain('data-testid="t.consent"');
    expect(html).toContain('Enter the customer id first');
    expect(html).not.toContain('Paste the consent record id');
  });

  it('TEST-VER-CONSENT-011 it lists the customer consent by when and how it was given', () => {
    const html = render({ subjectId: CUSTOMER, value: CONSENT }, [consent()]);
    expect(html).toContain('Verification consent');
    expect(html).toContain('Given 4 Dec 2026 · in person · QA Test Agency · …X8VR78');
  });

  it('TEST-VER-CONSENT-012 with no usable consent it says so and links to record one, inside or outside a router', () => {
    const none = [consent({ purpose: 'CONTACT' }), consent({ id: 'cnst_x', status: 'WITHDRAWN' })];
    for (const router of [true, false]) {
      const html = render({ subjectId: CUSTOMER }, none, router);
      expect(html).toContain('No active consent for verification checks');
      expect(html).toContain(`/customers/${CUSTOMER}/consents?record=VERIFICATION_CHECK`);
    }
  });

  it('TEST-VER-CONSENT-013 a lead lists its own consents (GET /v1/leads/{id}/consents), and with none links to the lead', () => {
    const LEAD = 'lead_01M92PPD29R7NHV26RQ68VARTE';
    const renderLead = (cached: ConsentResource[]) => {
      const client = new QueryClient();
      client.setQueryData(['lead-consents', LEAD], cached);
      return renderToString(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <ConsentSelect
              subjectType="LEAD"
              subjectId={LEAD}
              value={CONSENT}
              onChange={() => {}}
              testId="t.consent"
            />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    };
    const html = renderLead([consent({ subjectType: 'LEAD', subjectId: LEAD })]);
    expect(html).toContain('Verification consent');
    expect(html).toContain('Given 4 Dec 2026 · in person');
    expect(html).not.toContain('Paste the consent record id');
    const none = renderLead([]);
    expect(none).toContain('No active consent for verification checks');
    expect(none).toContain(`/leads/${LEAD}`);
  });

  it('TEST-VER-CONSENT-014 a form error replaces the guidance', () => {
    const html = render({ subjectId: CUSTOMER, error: true, helperText: 'Choose the consent.' }, [consent()]);
    expect(html).toContain('Choose the consent.');
    // With no consent on offer, the link to record one stays next to the error.
    const none = render({ subjectId: CUSTOMER, error: true, helperText: 'Choose the consent.' }, []);
    expect(html).not.toContain('record=VERIFICATION_CHECK');
    expect(none).toContain('Choose the consent.');
    expect(none).toContain('record=VERIFICATION_CHECK');
  });

  it('TEST-VER-CONSENT-015 a connector lists its KYC consent, and with none links to the Connectors page', () => {
    const CON = 'con_01M908DG9HT9V9GCSG2RH0MXMX';
    const withConsent = new QueryClient();
    withConsent.setQueryData(['connector-kyc-consent', CON], {
      consentId: CONSENT,
      connectorId: CON,
      noticeVersion: 'V1.0',
      channel: 'IN_PERSON',
      evidenceRef: null,
      capturedBy: 'usr_demo_01',
      capturedAt: '2026-12-04T10:00:00.000Z',
      expiresAt: null,
    });
    const shown = renderToString(
      <QueryClientProvider client={withConsent}>
        <MemoryRouter>
          <ConsentSelect subjectType="CONNECTOR" subjectId={CON} value={CONSENT} onChange={() => {}} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(shown).toContain('Given 4 Dec 2026 · in person · …X8VR78');

    const without = new QueryClient();
    without.setQueryData(['connector-kyc-consent', CON], null);
    const none = renderToString(
      <QueryClientProvider client={without}>
        <MemoryRouter>
          <ConsentSelect subjectType="CONNECTOR" subjectId={CON} value="" onChange={() => {}} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    // renderToString writes the apostrophe as &#x27;
    expect(none).toContain('Record it on the connector&#x27;s Verification tab');
    expect(none).toContain('href="/connectors"');
  });
});
