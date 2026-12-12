// P4-11: the live status badge of a lender case. Pure rules, no React. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { apiBadge, canPushAgain, lastSyncLine } from './api-status';

const status = (over: Record<string, unknown> = {}) => ({
  connected: true,
  statusSource: 'LENDER_API' as const,
  lastSyncOutcome: 'UPDATED' as const,
  ...over,
});
const can =
  (...codes: string[]) =>
  (code: string) =>
    codes.includes(code);

describe('P4-11 the case badge', () => {
  it("TEST-LAC-WEB-020 a connected case whose status the banking partner set says it is live; one set by hand says the banking partner's updates will replace it", () => {
    expect(apiBadge(status())).toMatchObject({
      label: "Live from the banking partner's API",
      tone: 'success',
      failed: false,
    });
    expect(apiBadge(status({ statusSource: 'MANUAL' }))).toMatchObject({
      label: 'Banking partner API connected',
      tone: 'info',
      failed: false,
    });
    expect(apiBadge(status({ statusSource: null }))!.label).toBe('Banking partner API connected');
    expect(apiBadge(status({ statusSource: 'LENDER_FILE' }))!.explanation).toMatch(/by hand or from a sheet/);
  });

  it('TEST-LAC-WEB-021 a failed last sync turns the badge to a warning and says so, whichever way the status was set', () => {
    for (const statusSource of ['LENDER_API', 'MANUAL'] as const) {
      const b = apiBadge(status({ statusSource, lastSyncOutcome: 'FAILED' }))!;
      expect(b.tone).toBe('warning');
      expect(b.failed).toBe(true);
      expect(b.explanation).toMatch(/failed/);
    }
  });

  it("TEST-LAC-WEB-022 a case the banking partner's API has nothing to do with shows no badge; one whose connection was switched off says it will not change on its own", () => {
    expect(apiBadge(status({ connected: false, statusSource: 'MANUAL' }))).toBeNull();
    expect(apiBadge(status({ connected: false, statusSource: null }))).toBeNull();
    expect(apiBadge(status({ connected: false }))).toMatchObject({
      label: 'Banking partner API switched off',
      tone: 'default',
    });
    expect(apiBadge(status({ connected: false }))!.explanation).toMatch(/will not change on its own/);
  });

  it('TEST-LAC-WEB-023 the last sync is said plainly', () => {
    const fmt = () => '1 Dec 2026, 10:05';
    expect(lastSyncLine({ lastSyncAt: null, lastSyncOutcome: null })).toBe('Not synced yet.');
    expect(lastSyncLine({ lastSyncAt: '2026-12-01T10:05:00Z', lastSyncOutcome: 'PUSHED' }, fmt)).toBe(
      'Last synced 1 Dec 2026, 10:05 (case pushed).',
    );
    expect(lastSyncLine({ lastSyncAt: '2026-12-01T10:05:00Z', lastSyncOutcome: 'NO_CHANGE' }, fmt)).toBe(
      'Last synced 1 Dec 2026, 10:05 (nothing changed).',
    );
  });

  it('TEST-LAC-WEB-024 push again is offered only for a case submitted by the API channel, still SUBMITTED, not yet taken by the banking partner, with a connection, to someone who may submit', () => {
    const c = { status: 'SUBMITTED' as const, submissionChannel: 'API' as const, lenderReference: null };
    expect(canPushAgain(c, true, can('lender_case.submit'))).toBe(true);
    expect(canPushAgain(c, false, can('lender_case.submit'))).toBe(false);
    expect(canPushAgain(c, true, can('lender_case.read'))).toBe(false);
    expect(canPushAgain({ ...c, lenderReference: 'LX-991' }, true, can('lender_case.submit'))).toBe(false);
    expect(canPushAgain({ ...c, submissionChannel: 'PORTAL' }, true, can('lender_case.submit'))).toBe(false);
    expect(canPushAgain({ ...c, submissionChannel: null }, true, can('lender_case.submit'))).toBe(false);
    for (const s of [
      'DRAFT',
      'PACKAGE_READY',
      'UNDER_PROCESSING',
      'QUERY_RAISED',
      'SANCTIONED',
      'REJECTED',
    ] as const) {
      expect(canPushAgain({ ...c, status: s }, true, can('lender_case.submit')), s).toBe(false);
    }
  });
});
