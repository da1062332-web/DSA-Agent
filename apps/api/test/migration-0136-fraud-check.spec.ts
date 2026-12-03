// P4-16 migration 0136 static checks (owner: Prathamesh). No database: runs in `npm test`. The rehearsal on a throwaway Postgres is
// migration-0136-fraud-check.int.spec.ts, and tools/rehearsal-0136.spec.ts checks the migration against its verify and rollback scripts.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ID_PREFIXES, PERMISSION_CODES, STANDARD_CAPABILITY_DESCRIPTORS } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS_M136, ROLES } from '../../../seeds/demo/platform';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M136 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000136_'))!;
const sql = readFileSync(path.join(MIGRATIONS, M136), 'utf8');

const pairsIn = (text: string): string[] =>
  [...text.matchAll(/\(\s*'(ROLE-[A-Z-]+)'\s*,\s*'(fraud\.[a-z]+)'\s*\)/g)]
    .map((m) => `${m[1]} ${m[2]}`)
    .sort();
const seedPairs = Object.entries(ROLE_GRANTS_M136)
  .flatMap(([role, codes]) => codes.map((c) => `${role} ${c}`))
  .sort();

describe('P4-16 migration 0136 (static)', () => {
  it('TEST-FRD-M136-S1 the migration and the demo seed grant exactly the same five role/permission pairs', () => {
    expect(pairsIn(sql)).toHaveLength(5);
    expect(pairsIn(sql)).toEqual(seedPairs);
  });

  it('TEST-FRD-M136-S2 Loan operations only reads; the owner and Compliance also override; nobody else holds either code', () => {
    expect(seedPairs.filter((p) => p.endsWith('fraud.override'))).toEqual([
      'ROLE-COMPLIANCE fraud.override',
      'ROLE-ORG-OWNER fraud.override',
    ]);
    expect(seedPairs.filter((p) => p.endsWith('fraud.read'))).toEqual([
      'ROLE-COMPLIANCE fraud.read',
      'ROLE-LOAN-OPS fraud.read',
      'ROLE-ORG-OWNER fraud.read',
    ]);
    for (const role of ROLES) {
      const held = role.permissions.filter((p) => p.startsWith('fraud.'));
      if (!['ROLE-ORG-OWNER', 'ROLE-COMPLIANCE', 'ROLE-LOAN-OPS'].includes(role.code)) {
        expect(held, role.code).toEqual([]);
      }
    }
  });

  it('TEST-FRD-M136-S3 the seeded roles hold the new codes, so a newly provisioned tenant gets them too', () => {
    for (const [role, codes] of Object.entries(ROLE_GRANTS_M136)) {
      const seeded = ROLES.find((r) => r.code === role);
      expect(seeded, role).toBeDefined();
      for (const c of codes) expect(seeded!.permissions, `${role} ${c}`).toContain(c);
    }
  });

  it('TEST-FRD-M136-S4 the migration defines the two permission codes it grants, and the contracts carry them, the two id prefixes and the FRAUD.CHECK descriptor', () => {
    for (const code of ['fraud.read', 'fraud.override']) {
      expect(sql).toMatch(new RegExp(`\\('${code.replace('.', '\\.')}',`));
      expect(PERMISSION_CODES as readonly string[]).toContain(code);
    }
    expect(ID_PREFIXES as readonly string[]).toContain('frc');
    expect(ID_PREFIXES as readonly string[]).toContain('nlt');
    const descriptor = STANDARD_CAPABILITY_DESCRIPTORS.find((d) => d.capability === 'FRAUD.CHECK');
    expect(descriptor?.category).toBe('FRAUD');
    expect(descriptor?.supportedProviders).toEqual(['FRAUD_REST', 'MOCK']);
    expect(descriptor?.dataClassification).toBe('S2');
  });

  it('TEST-FRD-M136-S5 the migration only adds: it deletes, truncates and drops nothing, and updates no row', () => {
    const statements = sql
      .split('\n')
      .filter((l) => !l.trimStart().startsWith('--'))
      .join('\n')
      .replace(
        /CREATE TRIGGER [a-z_]+ BEFORE (UPDATE|DELETE) ON [a-z_]+ FOR EACH ROW EXECUTE FUNCTION [a-z_]+\(\);/g,
        '',
      )
      .replace(/'[^']*'/g, "''");
    expect(statements).not.toMatch(/\b(DELETE|TRUNCATE|DROP)\b/i);
    expect(statements).not.toMatch(/\bUPDATE\s+(app\.)?[a-z_]+\s+SET\b/i);
  });
});
