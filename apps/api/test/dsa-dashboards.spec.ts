// P2-05 DSA dashboards, unit level (owner: Dipanshu). The permission and query checks run before any database call (the test app has
// no database); scope, period and money helpers are pure. Figures against a real database are in dsa-dashboards.int.spec.ts.
import { ErrorEnvelope, type PermissionCode, type RequestContext } from '@dsa/contracts';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  callerReach,
  commissionFigures,
  currentPeriod,
  periodOf,
  shiftMonth,
  toPaise,
  workingDaysOf,
} from '../src/modules/reporting/dsa-dashboards';
import { DEFAULT_BANK_CALENDAR } from '@dsa/contracts';
import { createTestApp, fakeAuth, testPrincipal } from './support/fake-auth';

const as = (codes: PermissionCode[]) =>
  createTestApp({
    auth: fakeAuth(
      testPrincipal({ grants: codes.map((code) => ({ code, scope: 'TENANT' as const, branchIds: [] })) }),
    ),
  });
const code = (res: request.Response) => ErrorEnvelope.parse(res.body).error.code;
const ctxWith = (grants: RequestContext['principal']['grants'], primaryBranchId = 'br_home') =>
  ({ principal: testPrincipal({ id: 'usr_me', primaryBranchId, grants }) }) as unknown as RequestContext;

describe('P2-05 DSA dashboards: permissions, scope and helpers', () => {
  it('TEST-DSA-API-001 every dashboard route needs report.read; performance.read or lead.read is not enough', async () => {
    for (const path of ['lender-funnel', 'commission-gap', 'turnaround', 'drilldown']) {
      const res = await request(as(['performance.read', 'lead.read'])).get(`/v1/reporting/${path}`);
      expect(res.status, path).toBe(403);
      expect(code(res)).toBe('FORBIDDEN');
    }
  });

  it('TEST-DSA-API-002 a tenant id, an unknown parameter or a bad month is 422', async () => {
    const app = as(['report.read']);
    for (const q of ['tenantId=ten_other', 'period=2026-13', 'period=2026-Q4', 'foo=1']) {
      const res = await request(app).get(`/v1/reporting/lender-funnel?${q}`);
      expect(res.status, q).toBe(422);
      expect(code(res)).toBe('VALIDATION_ERROR');
    }
    const limit = await request(app).get('/v1/reporting/drilldown?limit=500');
    expect(limit.status).toBe(422);
  });

  it("TEST-DSA-API-003 the reach comes from the report grants only: TENANT, else BRANCH, else the caller's own figures", () => {
    expect(callerReach(ctxWith([{ code: 'report.read', scope: 'TENANT', branchIds: [] }]))).toEqual({
      tenantWide: true,
      branchIds: null,
      ownUserId: null,
    });
    // A tenant-wide lead.read does not widen a branch-scoped report.read.
    expect(
      callerReach(
        ctxWith([
          { code: 'report.read', scope: 'BRANCH', branchIds: ['br_b', 'br_a'] },
          { code: 'lead.read', scope: 'TENANT', branchIds: [] },
        ]),
      ),
    ).toEqual({ tenantWide: false, branchIds: ['br_a', 'br_b'], ownUserId: null });
    // A branch grant with no listed branch means the user's own branch.
    expect(callerReach(ctxWith([{ code: 'report.read', scope: 'BRANCH', branchIds: [] }])).branchIds).toEqual(
      ['br_home'],
    );
    expect(callerReach(ctxWith([{ code: 'report.read', scope: 'OWN', branchIds: [] }]))).toEqual({
      tenantWide: false,
      branchIds: null,
      ownUserId: 'usr_me',
    });
    expect(() => callerReach(ctxWith([{ code: 'lead.read', scope: 'TENANT', branchIds: [] }]))).toThrow();
  });

  it('TEST-DSA-API-004 a month runs midnight to midnight in India; the default month is the Indian one', () => {
    const p = periodOf('2026-11');
    expect(p.start.toISOString()).toBe('2026-10-31T18:30:00.000Z');
    expect(p.end.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(p.endDate).toBe('2026-12-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-11', -5)).toBe('2026-06');
    // 30 Nov 20:00 UTC is already 1 Dec in India.
    expect(currentPeriod(new Date('2026-11-30T20:00:00Z'))).toBe('2026-12');
  });

  it('TEST-DSA-API-005 money is summed in paise; the gap shows as short or as excess, never negative', () => {
    expect(toPaise('1234.5')).toBe(123450n);
    expect(toPaise('-10.00')).toBe(-1000n);
    expect(toPaise(null)).toBe(0n);
    expect(commissionFigures(500000_00n, 420000_00n)).toEqual({
      earned: { amount: '500000.00', currency: 'INR' },
      received: { amount: '420000.00', currency: 'INR' },
      shortfall: { amount: '80000.00', currency: 'INR' },
      excess: { amount: '0.00', currency: 'INR' },
    });
    expect(commissionFigures(100n, 250n).excess.amount).toBe('1.50');
  });

  it('TEST-DSA-API-006 working days use the local date: a login at 23:00 in India and a sanction next morning is 1 day', () => {
    const c = { cal: DEFAULT_BANK_CALENDAR, source: 'DEFAULT' as const, name: 'd', timezone: 'Asia/Kolkata' };
    // Tue 3 Nov 2026 23:00 IST (17:30 UTC) → Wed 4 Nov 10:00 IST.
    expect(
      workingDaysOf(
        { started: new Date('2026-11-03T17:30:00Z'), ended: new Date('2026-11-04T04:30:00Z') },
        c,
      ),
    ).toBe(1);
    // Fri 13 Nov → Mon 16 Nov: Sat 14 is the 2nd Saturday, Sunday off.
    expect(
      workingDaysOf(
        { started: new Date('2026-11-13T06:00:00Z'), ended: new Date('2026-11-16T06:00:00Z') },
        c,
      ),
    ).toBe(1);
  });
});
