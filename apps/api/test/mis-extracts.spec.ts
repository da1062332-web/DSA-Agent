// TEST-RPT-MIS: P4-05 standard MIS extracts (owner: Bhushan). Scope, filters, schedule timing, CSV encoding and the streaming route,
// without a database: the definitions' page readers are replaced by synthetic pages here. The SQL itself is checked against a real
// database in mis-extracts.int.spec.ts. Synthetic data only.
import type { PermissionCode, PermissionGrant, RequestContext, Tx, TxRunner } from '@dsa/contracts';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MIS_DEFINITIONS, type MisDefinition, type MisRow } from '../src/modules/reporting/mis/definitions';
import { csvRowLine, resolveMisQuery, resolveMisScope } from '../src/modules/reporting/mis/extract';
import { nextDeliveryAt, previousPeriod } from '../src/modules/reporting/mis/schedule';
import { createTestApp, fakeAuth, testPrincipal } from './support/fake-auth';

const grant = (
  code: PermissionCode,
  scope: PermissionGrant['scope'] = 'TENANT',
  branchIds: string[] = [],
): PermissionGrant => ({
  code,
  scope,
  branchIds,
});
const ctxWith = (
  grants: PermissionGrant[],
  over: Partial<RequestContext['principal']> = {},
): RequestContext => ({
  principal: testPrincipal({ grants, primaryBranchId: 'br_home', ...over }),
  correlationId: 'corr_mis',
  now: new Date('2026-12-04T06:00:00Z'),
});

describe('TEST-RPT-MIS-SCOPE resolveMisScope', () => {
  it('TEST-RPT-MIS-001 tenant-wide grants see everything', () => {
    expect(resolveMisScope(ctxWith([grant('report.read'), grant('export.run')]))).toEqual({
      branchIds: null,
      ownerIds: null,
    });
  });

  it('TEST-RPT-MIS-002 a branch manager sees their branches; a BRANCH grant without ids means the home branch', () => {
    const scope = resolveMisScope(
      ctxWith([grant('report.read', 'BRANCH', ['br_pune', 'br_mum']), grant('export.run', 'BRANCH')]),
    );
    // report.read covers br_pune and br_mum; export.run only the home branch: the narrower wins.
    expect(scope).toEqual({ branchIds: [], ownerIds: null });
    const both = resolveMisScope(
      ctxWith([
        grant('report.read', 'BRANCH', ['br_pune', 'br_mum']),
        grant('export.run', 'BRANCH', ['br_pune']),
      ]),
    );
    expect(both).toEqual({ branchIds: ['br_pune'], ownerIds: null });
  });

  it('TEST-RPT-MIS-003 OWN scope limits to own records; TEAM adds the managed team', () => {
    const own = resolveMisScope(ctxWith([grant('report.read', 'OWN'), grant('export.run', 'TENANT')]));
    expect(own).toEqual({ branchIds: null, ownerIds: ['usr_01JTESTUSER0000000000000000'] });
    const team = resolveMisScope(
      ctxWith([grant('report.read', 'TEAM'), grant('export.run', 'TEAM')], {
        managedTeamMemberIds: ['usr_b', 'usr_a'],
      }),
    );
    expect(team.ownerIds).toEqual(['usr_01JTESTUSER0000000000000000', 'usr_a', 'usr_b'].sort());
  });
});

describe('TEST-RPT-MIS-QUERY resolveMisQuery', () => {
  const now = new Date('2026-12-04T06:00:00Z');
  it('TEST-RPT-MIS-004 a period is IST calendar days: from IST midnight to the IST midnight after `to`', () => {
    const q = resolveMisQuery(
      'ten_x',
      'RPT_MIS_RAW',
      { from: '2026-11-01', to: '2026-11-30' },
      { branchIds: null, ownerIds: null },
      now,
    );
    expect(q.fromInstant).toBe('2026-10-31T18:30:00.000Z');
    expect(q.toInstantExclusive).toBe('2026-11-30T18:30:00.000Z');
    expect(q.asOfDate).toBe('2026-12-04');
  });

  it('TEST-RPT-MIS-005 a lender filter on Go/No-Go is refused (422)', () => {
    expect(() =>
      resolveMisQuery(
        'ten_x',
        'RPT_GO_NO_GO',
        { lenderId: 'lnd_1' },
        { branchIds: null, ownerIds: null },
        now,
      ),
    ).toThrow(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
  });

  it('TEST-RPT-MIS-006 a branch outside the scope is refused (403); one inside narrows to it', () => {
    const scope = { branchIds: ['br_pune'], ownerIds: null };
    expect(() => resolveMisQuery('ten_x', 'RPT_WIP', { branchId: 'br_mum' }, scope, now)).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN' }),
    );
    expect(resolveMisQuery('ten_x', 'RPT_WIP', { branchId: 'br_pune' }, scope, now).scope.branchIds).toEqual([
      'br_pune',
    ]);
    expect(
      resolveMisQuery('ten_x', 'RPT_WIP', { branchId: 'br_x' }, { branchIds: null, ownerIds: null }, now)
        .scope.branchIds,
    ).toEqual(['br_x']);
  });
});

describe('TEST-RPT-MIS-SCHED delivery timing', () => {
  it('TEST-RPT-MIS-007 weekly runs Monday 09:00 IST; daily the next 09:00 IST; monthly the 1st', () => {
    // Friday 2026-12-04 11:30 IST.
    const friday = new Date('2026-12-04T06:00:00Z');
    expect(nextDeliveryAt('WEEKLY', friday).toISOString()).toBe('2026-12-07T03:30:00.000Z');
    expect(nextDeliveryAt('DAILY', friday).toISOString()).toBe('2026-12-05T03:30:00.000Z');
    expect(nextDeliveryAt('MONTHLY', friday).toISOString()).toBe('2027-01-01T03:30:00.000Z');
    // Exactly at a delivery time, the next one is booked (never the same instant twice).
    const mondayRun = new Date('2026-12-07T03:30:00.000Z');
    expect(nextDeliveryAt('WEEKLY', mondayRun).toISOString()).toBe('2026-12-14T03:30:00.000Z');
    // Early on a delivery day (before 09:00 IST), today's run is still ahead.
    expect(nextDeliveryAt('DAILY', new Date('2026-12-04T01:00:00Z')).toISOString()).toBe(
      '2026-12-04T03:30:00.000Z',
    );
  });

  it('TEST-RPT-MIS-008 the period just ended: yesterday, last Monday-Sunday, last month', () => {
    const mondayRun = new Date('2026-12-07T03:30:00.000Z');
    expect(previousPeriod('WEEKLY', mondayRun)).toEqual({ from: '2026-11-30', to: '2026-12-06' });
    expect(previousPeriod('DAILY', mondayRun)).toEqual({ from: '2026-12-06', to: '2026-12-06' });
    expect(previousPeriod('MONTHLY', new Date('2027-01-01T03:30:00.000Z'))).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(previousPeriod('MONTHLY', new Date('2027-03-01T03:30:00.000Z'))).toEqual({
      from: '2027-02-01',
      to: '2027-02-28',
    });
  });
});

describe('TEST-RPT-MIS-CSV encoding', () => {
  it('TEST-RPT-MIS-009 quotes every cell, doubles quotes and defuses spreadsheet formulas', () => {
    const def: MisDefinition = {
      code: 'RPT_WIP',
      columns: [
        { key: 'a', header: 'A' },
        { key: 'b', header: 'B' },
        { key: 'c', header: 'C' },
      ],
      page: async () => ({ rows: [], lastKey: null }),
    };
    expect(csvRowLine(def, { a: '=HYPERLINK("x")', b: 'Say "hi"', c: null })).toBe(
      `"'=HYPERLINK(""x"")","Say ""hi""",\r\n`,
    );
  });
});

// ── The streaming route, with a synthetic page reader ───────────────────────────────────────────────────────────────────────────────
const fakeTxRunner: TxRunner = { withTenantTx: async (_ctx, fn) => fn({} as Tx) } as TxRunner;
const original = { ...MIS_DEFINITIONS.RPT_WIP };

function syntheticWip(total: number) {
  const pages: Array<{ after: string | null; limit: number }> = [];
  MIS_DEFINITIONS.RPT_WIP.page = async (_tx, _q, after, limit) => {
    pages.push({ after, limit });
    const start = after === null ? 0 : Number(after.slice(4)) + 1;
    const rows: MisRow[] = [];
    for (let i = start; i < Math.min(total, start + limit); i++) {
      rows.push({ application_id: `app_${i}`, customer_mobile: '+91 ****** 0001', status: 'UNDER_REVIEW' });
    }
    return { rows, lastKey: rows.length ? `app_${start + rows.length - 1}` : null };
  };
  return pages;
}

const appFor = (
  codes: PermissionCode[],
  scope: PermissionGrant['scope'] = 'TENANT',
  branchIds: string[] = [],
) => {
  const audit = { record: vi.fn(async () => 'aud_1') };
  const app = createTestApp({
    auth: fakeAuth(
      testPrincipal({
        grants: codes.map((c) => grant(c, scope, branchIds)),
        primaryBranchId: 'br_home',
        authTime: new Date().toISOString(),
      }),
    ),
    deps: { txRunner: fakeTxRunner, audit },
  });
  return { app, audit };
};

describe('TEST-RPT-MIS-ROUTE GET /v1/reports/{code}/extract', () => {
  afterEach(() => {
    MIS_DEFINITIONS.RPT_WIP.page = original.page;
  });

  it('TEST-RPT-MIS-010 needs report.read and export.run (403 without either)', async () => {
    syntheticWip(1);
    await request(appFor(['report.read']).app)
      .get('/v1/reports/RPT_WIP/extract')
      .expect(403);
    await request(appFor(['export.run']).app)
      .get('/v1/reports/RPT_WIP/extract')
      .expect(403);
  });

  it('TEST-RPT-MIS-011 an unknown report is 404; an unknown filter is 422', async () => {
    const { app } = appFor(['report.read', 'export.run']);
    await request(app).get('/v1/reports/RPT_NOPE/extract').expect(404);
    await request(app).get('/v1/reports/RPT_WIP/extract?tenantId=ten_other').expect(422);
    await request(app).get('/v1/reports/RPT_WIP/extract?from=2026-12-01&to=2026-11-01').expect(422);
    await request(app).get('/v1/reports/RPT_GO_NO_GO/extract?lenderId=lnd_1').expect(422);
  });

  it('TEST-RPT-MIS-012 a branch manager asking for another branch gets 403 and nothing is audited', async () => {
    const { app, audit } = appFor(['report.read', 'export.run'], 'BRANCH', ['br_pune']);
    syntheticWip(3);
    await request(app).get('/v1/reports/RPT_WIP/extract?branchId=br_mum').expect(403);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('TEST-RPT-MIS-013 50,000 rows stream in fixed pages as one CSV, audited once with the filter used', async () => {
    const { app, audit } = appFor(['report.read', 'export.run'], 'BRANCH', ['br_pune']);
    const pages = syntheticWip(50_000);
    const started = Date.now();
    const res = await request(app)
      .get('/v1/reports/rpt_wip/extract?from=2026-11-01&to=2026-11-30')
      .buffer(true)
      .parse((r, cb) => {
        let data = '';
        r.setEncoding('utf8');
        r.on('data', (c: string) => (data += c));
        r.on('end', () => cb(null, data));
      })
      .expect(200);
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-disposition']).toContain('rpt_wip_2026-11-01_2026-11-30.csv');
    const lines = (res.body as string).split('\r\n').filter((l) => l !== '');
    expect(lines).toHaveLength(50_001);
    expect(lines[0]!.startsWith(`${String.fromCharCode(0xfeff)}"Application ID"`)).toBe(true);
    expect(lines[50_000]).toContain('"app_49999"');
    expect(pages.every((p) => p.limit === 2000)).toBe(true);
    // 25 full pages, then one empty read that proves the end (50,000 is an exact multiple of the page size).
    expect(pages).toHaveLength(26);
    expect(audit.record).toHaveBeenCalledTimes(1);
    const [, , event] = audit.record.mock.calls[0] as unknown as [unknown, unknown, Record<string, any>];
    expect(event.action).toBe('report.extracted');
    expect(event.after.filters).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(event.after.scope).toEqual({ branchIds: ['br_pune'], ownRecordsOnly: false });
  }, 30_000);

  it('TEST-RPT-MIS-014 a query that fails before the first row answers with the error envelope, not a CSV', async () => {
    const { app } = appFor(['report.read', 'export.run']);
    MIS_DEFINITIONS.RPT_WIP.page = async () => {
      throw new Error('relation does not exist');
    };
    const res = await request(app).get('/v1/reports/RPT_WIP/extract').expect(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(res.headers['content-type']).toContain('application/json');
  });

  it('TEST-RPT-MIS-015 the catalogue lists the five extracts with their filters', async () => {
    const { app } = appFor(['report.read']);
    const res = await request(app).get('/v1/reports').expect(200);
    const mis = (
      res.body.data as Array<{ code: string; category: string; extract?: { filters: string[] } }>
    ).filter((r) => r.category === 'MIS');
    expect(mis.map((r) => r.code)).toEqual([
      'RPT_MIS_RAW',
      'RPT_WIP',
      'RPT_SUD',
      'RPT_GO_NO_GO',
      'RPT_REJECT_REASONS',
    ]);
    expect(mis.find((r) => r.code === 'RPT_GO_NO_GO')!.extract!.filters).toEqual(['PERIOD', 'BRANCH']);
  });
});
