// P4-14 telephony dialler screens (owner: Bhushan). Synthetic data only.
import type { TelephonyCallDto } from '@dsa/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { durationLabel, isCallOpen, toE164 } from './api';
import { CallPanel } from './CallPanel';
import { agentFormProblems, savedMessage } from './TelephonySettingsPage';

const grants = vi.hoisted(() => ({ codes: ['telephony.call', 'call_recording.read'] as string[] }));
vi.mock('../../api/useMe', () => ({
  useMe: () => ({ data: { id: 'usr_01JTESTUSER' }, isLoading: false }),
  hasPermission: (_me: unknown, code: string) => grants.codes.includes(code),
}));

const LEAD = 'lead_01JTESTLEAD0000000000000001';
const call = (over: Partial<TelephonyCallDto> = {}): TelephonyCallDto => ({
  id: 'tcl_01JTESTCA00000000000000001',
  direction: 'OUTBOUND',
  status: 'COMPLETED',
  provider: 'MOCK_TELEPHONY',
  subjectType: 'LEAD',
  subjectId: LEAD,
  agentUserId: 'usr_01JTESTUSER',
  agentNumberMasked: '+91 ****** 0001',
  customerNumberMasked: '+91 ****** 1401',
  outcomeCode: 'CONNECTED',
  startedAt: '2026-12-04T05:00:00.000Z',
  answeredAt: '2026-12-04T05:00:05.000Z',
  endedAt: '2026-12-04T05:02:10.000Z',
  durationSeconds: 125,
  activityId: null,
  leadId: LEAD,
  recordingAvailable: true,
  createdAt: '2026-12-04T05:00:00.000Z',
  updatedAt: '2026-12-04T05:02:10.000Z',
  lockVersion: 2,
  ...over,
});

function render(
  calls: TelephonyCallDto[],
  mine = { numberMasked: '+91 ****** 0001', configured: true },
  props: { clickToCall?: boolean; action?: ReactNode; note?: string } = { clickToCall: true },
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
  qc.setQueryData(['telephony', 'calls', 'LEAD', LEAD], { data: calls });
  qc.setQueryData(['telephony', 'me'], mine);
  return renderToString(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <CallPanel subjectType="LEAD" subjectId={LEAD} {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('P4-14 call panel', () => {
  it('TEST-TEL-WEB-01 shows the Call button, the masked phone that rings first, and the log with a recording link', () => {
    const html = render([
      call(),
      call({
        id: 'tcl_01JTESTCA00000000000000002',
        direction: 'MISSED',
        status: 'NO_ANSWER',
        recordingAvailable: false,
        durationSeconds: 0,
      }),
    ]);
    expect(html).toContain('data-testid="telephony.call"');
    expect(html).toContain('data-testid="telephony.my-number"');
    expect(html).toContain('+91 ****** 0001');
    expect(html).toContain('data-testid="telephony.recording.tcl_01JTESTCA00000000000000001"');
    expect(html).not.toContain('telephony.recording.tcl_01JTESTCA00000000000000002');
    expect(html).toContain('Missed call');
    expect(html).toContain('2m 05s');
    // Never a full number: no run of five digits anywhere in the panel's text.
    const text = html
      .replace(/<style[\s\S]*?<\/style>/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/tcl_\w+/g, ' ');
    expect(text).not.toMatch(/\d{5,}/);
  });

  it('TEST-TEL-WEB-02 without call_recording.read there is no recording link; without telephony.call no Call button', () => {
    grants.codes = ['lead.read'];
    try {
      const html = render([call()]);
      expect(html).not.toContain('data-testid="telephony.call"');
      expect(html).not.toContain('telephony.recording.');
      expect(html).toContain('data-testid="telephony.log"');
    } finally {
      grants.codes = ['telephony.call', 'call_recording.read'];
    }
  });

  it('TEST-TEL-WEB-03 a user with no phone on file is told to ask an administrator', () => {
    const html = render([], { numberMasked: null as unknown as string, configured: false });
    expect(html).toContain('data-testid="telephony.not-mapped"');
    expect(html).toContain('data-testid="telephony.empty"');
  });
});

describe('P4-14 call panel with no calling system connected', () => {
  it('TEST-TEL-WEB-05 by default there is no Call button, no "rings first" line and no "not set up" notice, only the log', () => {
    const html = render([call()], { numberMasked: null as unknown as string, configured: false }, {});
    expect(html).not.toContain('data-testid="telephony.call"');
    expect(html).not.toContain('telephony.my-number');
    expect(html).not.toContain('telephony.not-mapped');
    expect(html).toContain('data-testid="telephony.log"');
  });

  it('TEST-TEL-WEB-06 the page can put its own action in the header and a note under it', () => {
    const html = render([], undefined, {
      action: <button data-testid="page.action">Show number</button>,
      note: 'This lead is converted, so it is not called from here.',
    });
    expect(html).toContain('data-testid="page.action"');
    expect(html).toContain('data-testid="telephony.note"');
    expect(html).toContain('This lead is converted, so it is not called from here.');
    expect(html).not.toContain('data-testid="telephony.call"');
  });
});

describe('P4-14 helpers and Settings form', () => {
  it('TEST-TEL-WEB-04 numbers are normalised to E.164 and anything else is refused', () => {
    expect(toE164('98765 43210')).toBe('+919876543210');
    expect(toE164('098765-43210')).toBe('+919876543210');
    expect(toE164('+91 98765 43210')).toBe('+919876543210');
    expect(toE164('12345')).toBeNull();
    expect(agentFormProblems(null, 'abc')).toHaveLength(2);
    expect(agentFormProblems('usr_01JTESTUSER', '9876543210')).toEqual([]);
  });

  it('TEST-TEL-WEB-05 open and ended statuses, and durations', () => {
    expect(isCallOpen('RINGING')).toBe(true);
    expect(isCallOpen('IN_PROGRESS')).toBe(true);
    expect(isCallOpen('COMPLETED')).toBe(false);
    expect(isCallOpen('FAILED')).toBe(false);
    expect(durationLabel(null)).toBe('0s');
    expect(durationLabel(42)).toBe('42s');
    expect(durationLabel(61)).toBe('1m 01s');
  });

  it('TEST-TEL-WEB-06 an inactive phone is not described as ringing after saving', () => {
    expect(savedMessage({ numberMasked: '+91 ****** 0101', status: 'ACTIVE' })).toBe(
      'Saved: calls for this user now ring +91 ****** 0101.',
    );
    const off = savedMessage({ numberMasked: '+91 ****** 0101', status: 'INACTIVE' });
    expect(off).toBe('Saved: +91 ****** 0101 is inactive, so this user cannot place calls.');
    expect(off).not.toContain('ring');
  });
});
