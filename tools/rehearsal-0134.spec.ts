import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Rehearsal for migration 0134 (P4-07 document intelligence: extracted fields, the INFECTED scan status, the version content guard). Static,
 * like rehearsal-0135.spec.ts, so it runs in `npm test` without Docker; the live apply on a throwaway Postgres is
 * apps/api/test/migration-0134-document-intelligence.int.spec.ts.
 *
 * What this guards: that the migration, its verify script and its rollback script stay in step, and that the migration stays additive.
 */
describe('Rehearsal for migration 0134: document extraction, INFECTED scan status, version content guard', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const migrationSql = readFileSync(
    path.join(root, 'supabase/migrations/20261001000134_document_intelligence.sql'),
    'utf8',
  );
  const verifySql = readFileSync(path.join(root, 'tools/sql/0134/verify.sql'), 'utf8');
  const rollbackSql = readFileSync(path.join(root, 'tools/sql/0134/rollback.sql'), 'utf8');
  const code = (sql: string) =>
    sql
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');

  it('TEST-MIG-0134-01 every column and constraint is added only when missing, so a second run changes nothing', () => {
    expect(migrationSql).toContain('ALTER TABLE document_version ADD COLUMN IF NOT EXISTS extracted jsonb;');
    expect(migrationSql).toContain(
      'ALTER TABLE document_version ADD COLUMN IF NOT EXISTS extracted_at timestamptz;',
    );
    for (const name of [
      'document_version_extracted_check',
      'document_version_extracted_pair_check',
      'document_version_extracted_clean_check',
    ]) {
      expect(migrationSql).toContain(`conname = '${name}'`);
      expect(migrationSql).toContain(`ADD CONSTRAINT ${name}`);
    }
    // The widening runs only when INFECTED is not already there.
    expect(migrationSql).toContain("IF v_def NOT LIKE '%''INFECTED''%' THEN");
  });

  it('TEST-MIG-0134-02 the extraction check refuses a long digit run, an Aadhaar-shaped number and a PAN-shaped text, and an extraction on a held file', () => {
    expect(migrationSql).toContain("extracted::text !~ '[0-9]{9,}'");
    expect(migrationSql).toContain("extracted::text !~ '[0-9]{4}[ -]?[0-9]{4}[ -]?[0-9]{4}'");
    expect(migrationSql).toContain("extracted::text !~ '[A-Z]{5}[0-9]{4}[A-Z]'");
    expect(migrationSql).toContain("jsonb_typeof(extracted) = 'object'");
    expect(migrationSql).toContain("CHECK (extracted IS NULL OR scan_status = 'CLEAN')");
    expect(migrationSql).toContain('CHECK ((extracted IS NULL) = (extracted_at IS NULL))');
  });

  it('TEST-MIG-0134-03 the scan status list is read from the live constraint and INFECTED appended, never retyped, and the migration refuses when it is not sure', () => {
    expect(migrationSql).toContain('pg_get_constraintdef');
    // The lookup finds the status list by its values, so the extraction check added above it (which also names scan_status) is not mistaken for it.
    expect(migrationSql).toContain("pg_get_constraintdef(k.oid) LIKE '%PENDING%'");
    expect(migrationSql).toContain("pg_get_constraintdef(k.oid) LIKE '%QUARANTINED%'");
    expect(migrationSql).toContain("v_values || 'INFECTED'::text");
    expect(migrationSql).toContain(
      'migration 0134 refused: expected exactly one CHECK on app.document_version.scan_status',
    );
    expect(migrationSql).toContain('migration 0134 refused: the status list of constraint');
    // The list is never typed out in the executable code.
    expect(code(migrationSql)).not.toMatch(/IN \('PENDING', 'CLEAN', 'QUARANTINED'/);
  });

  it('TEST-MIG-0134-04 the guard is replaced with the same rule plus two exceptions: the extraction columns, and the object key of a held file that becomes CLEAN', () => {
    expect(migrationSql).toContain('CREATE OR REPLACE FUNCTION document_version_content_guard()');
    expect(migrationSql).toContain(
      "IF OLD.scan_status IN ('QUARANTINED', 'INFECTED') AND NEW.scan_status = 'CLEAN' THEN",
    );
    // The object key is allowed to differ only inside that branch.
    const branch = migrationSql.slice(
      migrationSql.indexOf("IF OLD.scan_status IN ('QUARANTINED', 'INFECTED')"),
    );
    const [inside, outside] = branch.split('RETURN NEW;\n  END IF;');
    expect(inside).toContain("'object_key'");
    expect(outside).not.toContain("'object_key'");
    for (const column of [
      'scan_status',
      'review_status',
      'valid_until',
      'purged_at',
      'extracted',
      'extracted_at',
    ]) {
      expect(outside).toContain(`'${column}'`);
    }
    expect(outside).toContain("RAISE EXCEPTION 'document_version % is immutable'");
  });

  it('TEST-MIG-0134-05 nothing is dropped except the one constraint that is rebuilt, and no row is touched', () => {
    const body = code(migrationSql);
    expect(body).not.toMatch(/DROP TABLE|DROP COLUMN|TRUNCATE|DELETE FROM|UPDATE app\.|INSERT INTO/i);
    expect(body.match(/DROP CONSTRAINT/g)?.length).toBe(1);
    expect(migrationSql).toContain('Apply it BEFORE the application code of P4-07 is deployed');
  });

  it('TEST-MIG-0134-06 the verify script uses the catalogue and information_schema, and names the new columns only through them', () => {
    const v = code(verifySql);
    expect(v).not.toMatch(/::regclass/);
    expect(v).not.toMatch(/role_table_grants/);
    expect(v).toContain('to_regclass');
    // A plain reference to extracted or extracted_at would fail on a database without the migration.
    const offenders = verifySql
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .map((line) => line.replace(/'[^']*'/g, "''"))
      .filter((line) => /\bextracted(_at)?\b/.test(line) && !line.includes('to_jsonb(document_version)'));
    expect(offenders).toEqual([]);
  });

  it('TEST-MIG-0134-07 the rollback refuses before it changes anything, restores the guard before it drops the columns, and says what it discards', () => {
    expect(rollbackSql).toContain('rollback refused: a document version is INFECTED');
    expect(rollbackSql.indexOf('rollback refused')).toBeLessThan(
      rollbackSql.indexOf('DROP COLUMN IF EXISTS'),
    );
    expect(
      rollbackSql.indexOf('CREATE OR REPLACE FUNCTION app.document_version_content_guard()'),
    ).toBeLessThan(rollbackSql.indexOf('DROP COLUMN IF EXISTS extracted_at'));
    expect(
      rollbackSql.indexOf('DROP CONSTRAINT IF EXISTS document_version_extracted_clean_check'),
    ).toBeLessThan(rollbackSql.indexOf('DROP COLUMN IF EXISTS extracted_at'));
    expect(rollbackSql).toContain('DATA LOSS');
    expect(rollbackSql).toMatch(/^BEGIN;$/m);
    expect(rollbackSql).toMatch(/^COMMIT;$/m);
  });
});
