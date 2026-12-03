// apps/web/src/features/platform-admin/JobsTab.spec.tsx — P0-05: the Background Jobs tab of the Platform Console shows the REAL queues and parked
// items, says so when there are none, and says a failed read is a failed read (never an empty list). The web workspace tests screens with
// react-dom/server (no browser), so each case renders the tab with the data the page would hand it. Clicks are the callbacks the page passes in.
import type { DeadLetterItem, JobQueueInfo } from '@dsa/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { JobsAndQueues } from './api';
import {
  JOBS_READ_FAILED_TEXT,
  JobsTab,
  NO_DEAD_LETTERS_DESCRIPTION,
  NO_DEAD_LETTERS_TEXT,
  NO_QUEUES_TEXT,
  type JobsTabProps,
} from './JobsTab';

const queue = (over: Partial<JobQueueInfo> = {}): JobQueueInfo => ({
  queue: 'outbox-relay',
  activeJobs: 0,
  failedJobs: 0,
  delayedJobs: 0,
  completedJobs: 12,
  paused: false,
  ...over,
});

const deadLetter = (over: Partial<DeadLetterItem> = {}): DeadLetterItem => ({
  id: 'evt_parked_1',
  queue: 'outbox-relay',
  originalJobId: 'evt_parked_1',
  payload: { tenantId: 'ten_demo_01', type: 'lead.created' },
  errorReason: 'Error: subscriber down',
  failedAt: '2026-11-28T10:00:00.000Z',
  retryCount: 5,
  status: 'UNRESOLVED',
  ...over,
});

const noop = () => undefined;

function render(props: Partial<JobsTabProps> = {}): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToString(
    <QueryClientProvider client={client}>
      <JobsTab
        jobs={undefined}
        loading={false}
        failed={false}
        onPause={noop}
        onResume={noop}
        onReplay={noop}
        onDiscard={noop}
        {...props}
      />
    </QueryClientProvider>,
  );
}

const jobs = (over: Partial<JobsAndQueues> = {}): JobsAndQueues => ({
  queues: [queue(), queue({ queue: 'job-queue', failedJobs: 2, paused: true })],
  deadLetters: [deadLetter()],
  ...over,
});

describe('P0-05 Platform Console: the Background Jobs tab', () => {
  it('P0-05 real queues and parked items are shown, with the right action for each state and no sample-data notice', () => {
    const html = render({ jobs: jobs() });

    expect(html).toContain('outbox-relay');
    expect(html).toContain('job-queue');
    expect(html).toContain('ACTIVE');
    expect(html).toContain('PAUSED');
    // A running queue offers Pause, a paused one offers Resume.
    expect(html).toContain('Pause Queue');
    expect(html).toContain('Resume Queue');
    // The parked item: queue, reason, retries and the actions.
    expect(html).toContain('Error: subscriber down');
    expect(html).toContain('UNRESOLVED');
    expect(html).toContain('Replay');
    expect(html).toContain('Discard');
    // Nothing says "sample", and neither empty text nor error is drawn next to real data.
    expect(html).not.toMatch(/sample/i);
    expect(html).not.toContain('platform.jobs.sample-notice');
    expect(html).not.toContain('platform.jobs.no-queues');
    expect(html).not.toContain('platform.jobs.error');
    expect(html).not.toContain(NO_DEAD_LETTERS_TEXT);
  });

  it('P0-05 with no queues and nothing parked, the tab says so in plain words', () => {
    const html = render({ jobs: { queues: [], deadLetters: [] } });

    expect(html).toContain('platform.jobs.no-queues');
    expect(html).toContain(NO_QUEUES_TEXT);
    expect(html).toContain(NO_DEAD_LETTERS_TEXT);
    expect(html).toContain(NO_DEAD_LETTERS_DESCRIPTION);
    expect(html).not.toContain('platform.jobs.error');
    expect(html).not.toMatch(/sample/i);
  });

  it('P0-05 queues with nothing parked: the queues are shown and only the dead-letter table is empty', () => {
    const html = render({ jobs: jobs({ deadLetters: [] }) });

    expect(html).toContain('outbox-relay');
    expect(html).not.toContain('platform.jobs.no-queues');
    expect(html).toContain(NO_DEAD_LETTERS_TEXT);
  });

  it('P0-05 while the read is loading nothing claims there are no queues or no dead letters', () => {
    const html = render({ jobs: undefined, loading: true });

    expect(html).not.toContain(NO_QUEUES_TEXT);
    expect(html).not.toContain(NO_DEAD_LETTERS_TEXT);
    expect(html).not.toContain('platform.jobs.error');
  });

  it('P0-05 a failed read is shown as a failed read, with a retry, and is never drawn as an empty list', () => {
    const html = render({ jobs: undefined, failed: true, onRetry: noop });

    expect(html).toContain('platform.jobs.error');
    expect(html).toContain(JOBS_READ_FAILED_TEXT);
    expect(html).toContain('Retry');
    expect(html).not.toContain(NO_QUEUES_TEXT);
    expect(html).not.toContain(NO_DEAD_LETTERS_TEXT);
  });

  it('P0-05 when a refresh fails but earlier figures are held, those are kept on screen and no error replaces them', () => {
    const html = render({ jobs: jobs(), failed: true });

    expect(html).toContain('outbox-relay');
    expect(html).not.toContain('platform.jobs.error');
  });

  it('P0-05 an item that was already replayed or discarded keeps its status and its Replay and Discard buttons are disabled', () => {
    const handled = render({
      jobs: jobs({
        deadLetters: [deadLetter({ status: 'REPLAYED' }), deadLetter({ id: 'evt_2', status: 'DISCARDED' })],
      }),
    });
    const parked = render({ jobs: jobs() });

    expect(handled).toContain('REPLAYED');
    expect(handled).toContain('DISCARDED');
    expect(handled).toMatch(/<button[^>]*\bdisabled\b[^>]*>Replay/);
    expect(handled).toMatch(/<button[^>]*\bdisabled\b[^>]*>Discard/);
    expect(parked).not.toMatch(/<button[^>]*\bdisabled\b[^>]*>Replay/);
    expect(parked).not.toMatch(/<button[^>]*\bdisabled\b[^>]*>Discard/);
  });

  it('P0-05 the dead-letter table keeps its test id, and shows no event payload', () => {
    const html = render({ jobs: jobs() });

    expect(html).toContain('data-testid="platform.table.dead-letters"');
    // The row shows the reason and the retries; the payload (a tenant id and an item type) is not drawn.
    expect(html).not.toContain('lead.created');
    expect(html).not.toContain('ten_demo_01');
  });

  it('P0-05 no sample-data flag is left in the console source: not in the page, the tab or the client types', () => {
    // fileURLToPath decodes %20 in folders such as "Qloax Intern"; the raw URL pathname does not, which broke this test on Windows.
    const dir = path.dirname(fileURLToPath(import.meta.url));
    for (const file of ['PlatformConsolePage.tsx', 'JobsTab.tsx', 'api.ts']) {
      const source = fs.readFileSync(path.join(dir, file), 'utf8');
      expect(source, file).not.toContain('sampleData');
      expect(source, file).not.toContain('sample-notice');
      expect(source, file).not.toMatch(/Sample data/);
    }
  });
});
