// F-07 customer feedback screens: the view model, the customer's page and the staff page's tabs by permission.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import * as useMeModule from '../../api/useMe';
import { FeedbackPage } from './FeedbackPage';
import { PublicFeedbackPage } from './PublicFeedbackPage';
import { answerBody, answerProblem, groupLabel, npsText, responseRate } from './feedback-model';

vi.mock('./api', () => ({
  getPublicFeedback: vi.fn(),
  submitPublicFeedback: vi.fn(),
  getFeedbackReport: vi.fn(),
  getFeedbackSettings: vi.fn(),
  listFeedbackReviews: vi.fn(),
  reviewFeedback: vi.fn(),
  raiseComplaintFrom: vi.fn(),
  saveFeedbackSettings: vi.fn(),
}));
vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return { ...actual, useMe: vi.fn() };
});

describe('TEST-FBK-WEB-01 the feedback view model', () => {
  it('needs a score, keeps a comment to 500 characters and refuses identifiers in it', () => {
    expect(answerProblem(null, '')).toMatch(/score/);
    expect(answerProblem(0, '')).toBeNull();
    expect(answerProblem(7, 'x'.repeat(501))).toMatch(/500/);
    expect(answerProblem(3, 'my pan ABCDE1234F')).toMatch(/PAN/);
    expect(answerBody(4, '  slow  ', '')).toEqual({ score: 4, comment: 'slow' });
    expect(answerBody(9, '   ', '')).toEqual({ score: 9 });
    expect(answerBody(9, '', 'bot')).toEqual({ score: 9, website: 'bot' });
  });

  it('reads NPS, answer rate and month labels the way the report shows them', () => {
    expect(npsText(null)).toBe('—');
    expect(npsText(25)).toBe('+25');
    expect(npsText(-10)).toBe('-10');
    expect(npsText(0)).toBe('0');
    expect(responseRate({ sent: 0, responses: 0 })).toBe('—');
    expect(responseRate({ sent: 8, responses: 2 })).toBe('25%');
    expect(groupLabel('MONTH', { key: '2026-12', label: '2026-12' })).toMatch(/Dec.*2026/);
    expect(groupLabel('BRANCH', { key: 'br_1', label: 'Mumbai' })).toBe('Mumbai');
  });
});

const TOKEN = 'eyJ0IjoidGVuIn0.c2ln';

function renderPublic(view: unknown) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(['public-feedback', TOKEN], view);
  return renderToString(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/feedback/${TOKEN}`]}>
        <Routes>
          <Route path="/feedback/:token" element={<PublicFeedbackPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('TEST-FBK-WEB-02 the customer’s page', () => {
  it('shows the DSA, the question, eleven scores and a send button', () => {
    const html = renderPublic({
      businessName: 'Synthetic DSA Pvt Ltd',
      question: 'How likely are you to recommend us to a friend or family member?',
      answered: false,
      expiresAt: '2026-12-20T00:00:00.000Z',
    });
    expect(html).toContain('Synthetic DSA Pvt Ltd');
    expect(html).toContain('recommend us');
    for (let s = 0; s <= 10; s++) expect(html).toContain(`data-testid="feedback-public.score-${s}"`);
    expect(html).toContain('data-testid="feedback-public.submit"');
  });

  it('says thank you, with no form, once the link has been used', () => {
    const html = renderPublic({
      businessName: null,
      question: 'Q',
      answered: true,
      expiresAt: '2026-12-20T00:00:00.000Z',
    });
    expect(html).toContain('Thank you');
    expect(html).not.toContain('feedback-public.submit');
  });
});

function renderStaff(codes: string[]) {
  vi.mocked(useMeModule.useMe).mockReturnValue({
    data: {
      id: 'usr_1',
      permissions: codes,
      grants: codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] })),
    },
    isPending: false,
  } as unknown as ReturnType<typeof useMeModule.useMe>);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  return renderToString(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <FeedbackPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('TEST-FBK-WEB-03 the staff page shows only the tabs the person may use', () => {
  it('a report reader sees the report and the low scores, not the settings', () => {
    const html = renderStaff(['report.read']);
    expect(html).toContain('feedback.tab-report');
    expect(html).toContain('feedback.tab-reviews');
    expect(html).not.toContain('feedback.tab-settings');
  });

  it('an admin with config.manage sees the settings too', () => {
    const html = renderStaff(['config.manage']);
    expect(html).toContain('feedback.tab-settings');
  });
});
