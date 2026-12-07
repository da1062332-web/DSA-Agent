// Migration 0172 static checks (owner: Bhushan; task F-09). No database: runs in `npm test`.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PERMISSION_CODES } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS_M172, ROLES } from '../../../seeds/demo/platform';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M172 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000172_'))!;
const sql = readFileSync(path.join(MIGRATIONS, M172), 'utf8');
const verify = readFileSync(path.join(ROOT, 'tools/sql/0172/verify.sql'), 'utf8');
const rollback = readFileSync(path.join(ROOT, 'tools/sql/0172/rollback.sql'), 'utf8');
const manifest = readFileSync(path.join(ROOT, 'supabase/MANIFEST.md'), 'utf8');

const TABLES = ['partner_portal_setting', 'partner_invite', 'partner_signup'];
const CODES = ['partner_portal.manage', 'partner_signup.approve'];

describe('migration 0172 partner portal switch (static)', () => {
  it('TEST-PPS-MIG-01 all three tables have RLS enabled and forced, a tenant policy, and a grant to dsa_app without delete', () => {
    for (const t of TABLES) {
      expect(sql, t).toMatch(new RegExp(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`));
      expect(sql, t).toMatch(new RegExp(`ALTER TABLE ${t} FORCE ROW LEVEL SECURITY`));
      expect(sql, t).toMatch(new RegExp(`GRANT SELECT, INSERT, UPDATE ON ${t} TO dsa_app`));
      expect(sql, t).not.toMatch(new RegExp(`GRANT[^;]*DELETE[^;]*${t}`, 'i'));
    }
    expect(sql).toMatch(/tenant_id = app_tenant\(\)/);
  });

  it('TEST-PPS-MIG-02 a tenant with no setting reads as off and the backfill switches existing tenants on without overwriting', () => {
    expect(sql).toMatch(/enabled\s+boolean NOT NULL DEFAULT false/);
    expect(sql).toMatch(/INSERT INTO app\.partner_portal_setting[\s\S]*SELECT t\.id, true/);
    expect(sql).toMatch(/ON CONFLICT \(tenant_id\) DO NOTHING/);
    expect(sql).toMatch(/"selfSignUp": false/);
  });

  it('TEST-PPS-MIG-03 the sections are booleans only, the PAN is encrypted and hashed, and only a masked account is kept', () => {
    expect(sql).toMatch(/partner_portal_setting_sections_check/);
    expect(sql).toMatch(/pan_ciphertext\s+bytea NOT NULL/);
    expect(sql).toMatch(/pan_hash\s+bytea NOT NULL/);
    expect(sql).toMatch(/account_masked\s+text NOT NULL CHECK \(account_masked ~ '\^X\+\[0-9\]\{4\}\$'\)/);
    expect(sql).not.toMatch(/account_number|full_pan|\bpan\s+text/i);
  });

  it('TEST-PPS-MIG-04 an invite is stored as a hash and a sign-up uses it once', () => {
    expect(sql).toMatch(/token_hash\s+text NOT NULL UNIQUE CHECK \(token_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/);
    expect(sql).toMatch(/partner_signup_invite_uq UNIQUE \(tenant_id, invite_id\)/);
    expect(sql).toMatch(/SECURITY DEFINER/);
    expect(sql).toMatch(/used_at IS NULL AND expires_at > now\(\)/);
  });

  it('TEST-PPS-MIG-05 the two permissions exist in the contracts, go to the DSA owner only, and match the seed, verify and rollback', () => {
    for (const c of CODES) {
      expect(PERMISSION_CODES as readonly string[], c).toContain(c);
      expect(sql, c).toContain(c);
      expect(verify, c).toContain(c);
      expect(rollback, c).toContain(c);
    }
    expect(ROLE_GRANTS_M172).toEqual({ 'ROLE-ORG-OWNER': CODES });
    const owner = ROLES.find((r) => r.code === 'ROLE-ORG-OWNER');
    for (const c of CODES) expect(owner?.permissions, c).toContain(c);
    for (const r of ROLES.filter((x) => x.code !== 'ROLE-ORG-OWNER')) {
      for (const c of CODES) expect(r.permissions, `${r.code} ${c}`).not.toContain(c);
    }
    expect(sql).toMatch(/\('ROLE-ORG-OWNER', 'partner_portal\.manage'\)/);
    expect(sql).toMatch(/\('ROLE-ORG-OWNER', 'partner_signup\.approve'\)/);
  });

  it('TEST-PPS-MIG-06 the rollback refuses while invites or sign-ups exist, and the MANIFEST lists M-172', () => {
    expect(rollback).toMatch(/Refusing to roll back 0172/);
    expect(rollback).toMatch(/DROP TABLE IF EXISTS app\.partner_portal_setting/);
    expect(manifest).toMatch(/\| M-172 \| `20261001000172_partner_portal_switch\.sql`/);
  });
});
