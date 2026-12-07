// Migration 0171 static checks (owner: Bhushan; task F-06). No database: runs in `npm test`.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M171 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000171_'))!;
const sql = readFileSync(path.join(MIGRATIONS, M171), 'utf8');
const verify = readFileSync(path.join(ROOT, 'tools/sql/0171/verify.sql'), 'utf8');
const rollback = readFileSync(path.join(ROOT, 'tools/sql/0171/rollback.sql'), 'utf8');
const manifest = readFileSync(path.join(ROOT, 'supabase/MANIFEST.md'), 'utf8');

describe('migration 0171 visit plan (static)', () => {
  it('TEST-VIS-MIG-01 the new table has RLS enabled and forced, a tenant policy, and the grant to dsa_app without delete', () => {
    expect(sql).toMatch(/ALTER TABLE visit_plan ENABLE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/ALTER TABLE visit_plan FORCE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/visit_plan_tenant_isolation/);
    expect(sql).toMatch(/tenant_id = app_tenant\(\)/);
    expect(sql).toMatch(/GRANT SELECT, INSERT, UPDATE ON visit_plan TO dsa_app/);
    expect(sql).not.toMatch(/GRANT[^;]*DELETE[^;]*visit_plan/i);
  });

  it('TEST-VIS-MIG-02 a coordinate can only exist with the consent moment and a DONE visit (CHECKs, not convention)', () => {
    expect(sql).toMatch(/visit_plan_location_consent_check/);
    expect(sql).toMatch(/location_consent_at IS NOT NULL/);
    expect(sql).toMatch(/visit_plan_location_pair_check/);
    expect(sql).toMatch(/visit_plan_location_range_check/);
  });

  it('TEST-VIS-MIG-03 only a lead or a loan application can be visited, matching what a follow-up task can link to', () => {
    expect(sql).toMatch(
      /subject_type\s+text NOT NULL CHECK \(subject_type IN \('LEAD', 'LOAN_APPLICATION'\)\)/,
    );
  });

  it('TEST-VIS-MIG-04 one live plan per person, day and record', () => {
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS visit_plan_live_subject_uq/);
    expect(sql).toMatch(/status IN \('PLANNED', 'DONE'\)/);
  });

  it('TEST-VIS-MIG-05 the verify script checks every constraint named, the rollback refuses while rows exist, and the MANIFEST lists M-171', () => {
    for (const name of [
      'visit_plan_done_activity_check',
      'visit_plan_done_time_check',
      'visit_plan_missed_reason_check',
      'visit_plan_location_pair_check',
      'visit_plan_location_consent_check',
      'visit_plan_location_range_check',
      'visit_plan_accuracy_check',
    ]) {
      expect(sql, name).toContain(name);
      expect(verify, name).toContain(name);
    }
    expect(rollback).toMatch(/Refusing to roll back 0171/);
    expect(rollback).toMatch(/DROP TABLE IF EXISTS app\.visit_plan/);
    expect(manifest).toMatch(/\| M-171 \| `20261001000171_visit_plan\.sql`/);
  });
});
