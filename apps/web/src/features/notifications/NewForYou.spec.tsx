// Which record a sidebar dot is about (TEST-NEWFY): the lead or application is marked in its list, and the Leads list names the leads
// waiting to be opened.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LEAD_PAGES, NewForYouBadge, NewLeadsStrip, STRIP_LIMIT } from './NewForYou';
import { noticeRecordId, type UnreadNotice } from './unread-notices';

let byRecord = new Map<string, UnreadNotice>();
vi.mock('./unread-notices', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  useUnreadNoticesByRecord: () => byRecord,
}));

const notice = (id: string, deepLink: string, title = 'A lead has been assigned to you'): UnreadNotice => ({
  id,
  deepLink,
  title,
});
const strip = () =>
  renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <NewLeadsStrip />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('TEST-NEWFY which record the dot is about', () => {
  beforeEach(() => {
    byRecord = new Map();
  });

  it('TEST-NEWFY-01 the record a notification is about is the id after the base path', () => {
    expect(noticeRecordId('/leads/lead_01', '/leads')).toBe('lead_01');
    expect(noticeRecordId('/leads/lead_01?tab=docs', '/leads')).toBe('lead_01');
    expect(noticeRecordId('/applications/app_01/', '/applications')).toBe('app_01');
  });

  it('TEST-NEWFY-02 a page under the base that is not a record, a deeper page and another base name no record', () => {
    for (const page of LEAD_PAGES) expect(noticeRecordId(`/leads/${page}`, '/leads', LEAD_PAGES)).toBeNull();
    expect(noticeRecordId('/leads', '/leads')).toBeNull();
    expect(noticeRecordId('/leads/lead_01/edit', '/leads')).toBeNull();
    expect(noticeRecordId('/leadsboard/x', '/leads')).toBeNull();
    expect(noticeRecordId('/tasks', '/leads')).toBeNull();
    expect(noticeRecordId('https://example.test/leads/lead_01', '/leads')).toBeNull();
    expect(noticeRecordId(null, '/leads')).toBeNull();
  });

  it('TEST-NEWFY-03 a record with an unread notification shows "New for you" with what it says; one without shows nothing', () => {
    const html = renderToString(
      <NewForYouBadge notice={notice('ntf_1', '/leads/lead_01')} testId="leads.new.lead_01" />,
    );
    expect(html).toContain('data-testid="leads.new.lead_01"');
    expect(html).toContain('New for you');
    expect(renderToString(<NewForYouBadge notice={undefined} testId="leads.new.lead_02" />)).toBe('');
  });

  it('TEST-NEWFY-04 no unread lead, no strip', () => {
    expect(strip()).toBe('');
  });

  it('TEST-NEWFY-05 one waiting lead gives the strip one link to that lead', () => {
    byRecord = new Map([['lead_01', notice('ntf_1', '/leads/lead_01')]]);
    const html = strip();
    expect(html).toContain('data-testid="leads.new-for-you"');
    expect(html).toContain('A lead was assigned to you:');
    expect(html).toContain('href="/leads/lead_01"');
  });

  it('TEST-NEWFY-06 many waiting leads show the first few by link and count the rest', () => {
    byRecord = new Map(
      Array.from({ length: STRIP_LIMIT + 2 }, (_, i) => [
        `lead_${i}`,
        notice(`ntf_${i}`, `/leads/lead_${i}`),
      ]),
    );
    const html = strip();
    expect(html).toContain(`${STRIP_LIMIT + 2} leads were assigned to you:`);
    expect(html.match(/data-testid="leads\.new-for-you\.lead_\d+"/g)).toHaveLength(STRIP_LIMIT);
    expect(html).toMatch(/and\s*(<!-- -->)?2(<!-- -->)?\s*more/);
  });
});
