// TEST-SEC-001 cases for attendance geo check-in (owner: Devyani, task P3-04, migration 0142). An attendance row now
// says where somebody physically was, which makes it the most sensitive row in the workforce module: a leak is not a
// record of a working day but a record of a person's movements. Two things are checked here that a unit test cannot —
// that the tenant predicate holds against a real database with RLS, and that a tenant B principal holding every admin
// permission reads none of tenant A's located check-ins. The behaviour itself is in apps/api/test/workforce.spec.ts.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const CODES: PermissionCode[] = [...ALL_ADMIN, 'attendance.read', 'attendance.manage'];

/** A located check-in for the tenant's first user, on today's date. */
async function locatedCheckIn(t: IsolationEnv['A'], id: string, lat: number, lon: number) {
  await env.admin.query(
    `insert into app.attendance_record (id, tenant_id, user_id, date, check_in, status,
                                        latitude, longitude, accuracy_m, location_consent_at,
                                        created_by, updated_by)
     values ($1, $2, $3, current_date, now(), 'PRESENT', $4, $5, 18.4, now(), $3, $3)`,
    [id, t.tenantId, t.userIds[0], lat, lon],
  );
}

beforeAll(async () => {
  env = await startIsolationEnv();
  // Mumbai for tenant A, Delhi for tenant B: distinct enough that a crossed row is obvious in a failure message.
  await locatedCheckIn(env.A, 'att_iso_geo_a1', 19.076, 72.8777);
  await locatedCheckIn(env.B, 'att_iso_geo_b1', 28.6139, 77.209);
});
afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 attendance geo check-in: tenants never cross', () => {
  it('WRK-GET-ATTENDANCE: each tenant reads only its own located check-ins', async () => {
    const a = await request(env.appAs(env.A, CODES)).get('/v1/attendance');
    expect(a.status).toBe(200);
    expect(a.body.records.map((r: { id: string }) => r.id)).toEqual(['att_iso_geo_a1']);
    // The coordinate itself comes back, so a leak would be visible rather than merely counted.
    expect(a.body.records[0].latitude).toBeCloseTo(19.076, 5);

    const b = await request(env.appAs(env.B, CODES)).get('/v1/attendance');
    expect(b.status).toBe(200);
    expect(b.body.records.map((r: { id: string }) => r.id)).toEqual(['att_iso_geo_b1']);
    expect(b.body.records[0].latitude).toBeCloseTo(28.6139, 5);
  });

  it("WRK-GET-ATTENDANCE: naming another tenant's user in the filter returns nothing, not their rows", async () => {
    // The userId filter is applied inside the tenant predicate, so a known id from the other tenant is simply absent.
    const res = await request(env.appAs(env.B, CODES)).get(`/v1/attendance?userId=${env.A.userIds[0]}`);
    expect(res.status).toBe(200);
    expect(res.body.records).toEqual([]);
  });

  it('WRK-POST-ATTENDANCE-CHECK-IN: a located check-in is written under the caller own tenant', async () => {
    // The tenant comes only from the token, so there is no field to aim at another tenant with; this proves the row
    // lands where the token says and carries its consent.
    const res = await request(env.appAs(env.B, CODES))
      .post('/v1/attendance/check-in')
      .send({ locationConsent: true, location: { latitude: 12.9716, longitude: 77.5946, accuracyM: 22 } });

    // Tenant B's first user already checked in today, so this is the idempotent path; either way it must be B's row.
    expect([200, 201]).toContain(res.status);
    expect(res.body.tenantId).toBe(env.B.tenantId);

    const crossed = await env.admin.query(
      `select count(*)::int as n from app.attendance_record
        where tenant_id = $1 and latitude is not null and longitude between 72 and 73`,
      [env.B.tenantId],
    );
    expect(crossed.rows[0].n).toBe(0);
  });

  it('attendance_record refuses a coordinate with no recorded consent, even from the admin connection', async () => {
    // The database is the backstop, not the service: migration 0142's attendance_location_consent_check means a row
    // written by anything at all still cannot carry a location nobody agreed to give.
    await expect(
      env.admin.query(
        `insert into app.attendance_record (id, tenant_id, user_id, date, check_in, status, latitude, longitude,
                                            created_by, updated_by)
         values ($1, $2, $3, current_date - 1, now(), 'PRESENT', 19.1, 72.9, $3, $3)`,
        ['att_iso_geo_noconsent', env.A.tenantId, env.A.userIds[0]],
      ),
    ).rejects.toThrow(/attendance_location_consent_check/);
  });

  it('attendance_record refuses half a coordinate', async () => {
    // A latitude on its own would put a pin in the Gulf of Guinea.
    await expect(
      env.admin.query(
        `insert into app.attendance_record (id, tenant_id, user_id, date, check_in, status, latitude,
                                            location_consent_at, created_by, updated_by)
         values ($1, $2, $3, current_date - 2, now(), 'PRESENT', 19.1, now(), $3, $3)`,
        ['att_iso_geo_halfpoint', env.A.tenantId, env.A.userIds[0]],
      ),
    ).rejects.toThrow(/attendance_location_pair_check/);
  });
});
