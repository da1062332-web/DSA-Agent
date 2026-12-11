// apps/api/test/rules-scope-ref.spec.ts — owner: Developer 2 & 6. A scoped rule set must name a record that exists (API-BRE rule sets).
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createTestApp, fakeAuth, testPrincipal } from './support/fake-auth';
import { createMockRulesStore } from './support/mock-rules-db';

const author = testPrincipal({
  id: 'usr_author_01',
  tenantId: 'ten_01JTESTTENANT00000000000000',
  authTime: new Date().toISOString(),
  grants: [{ code: 'rule.author', scope: 'TENANT', branchIds: [] }],
});

const KNOWN = {
  BRANCH: 'br_01JTESTBRANCH00000000000000',
  LENDER: 'lnd_01JTESTLENDER00000000000000',
  PRODUCT_VERSION: 'prv_01JTESTVERSION000000000000',
} as const;

function app() {
  const store = createMockRulesStore();
  return createTestApp({
    auth: fakeAuth(author),
    deps: {
      txRunner: store.runner,
      userDirectory: { branchExists: async (_tx: unknown, id: string) => id === KNOWN.BRANCH } as never,
      lenderPort: { exists: async (_tx, id) => id === KNOWN.LENDER },
      productVersionPort: {
        getVersion: async (_tx, id) => (id === KNOWN.PRODUCT_VERSION ? ({ id } as never) : null),
      },
    },
  });
}

const body = (scopeType: string, scopeRef: string) => ({
  decisionKey: 'DK-lead.duplicate',
  scopeType,
  scopeRef,
  name: 'Scoped rules',
});

describe('Rule set scope reference', () => {
  it.each(Object.keys(KNOWN) as (keyof typeof KNOWN)[])(
    'TEST-BRE-SCOPE-001 %s: refuses an unknown reference with 404 and accepts a known one',
    async (scopeType) => {
      const unknown = await request(app())
        .post('/v1/rule-sets')
        .send(body(scopeType, 'not-a-real-id ABCDE1234F'));
      expect(unknown.status).toBe(404);
      expect(unknown.body.error.code).toBe('NOT_FOUND');
      expect(JSON.stringify(unknown.body)).not.toContain('ABCDE1234F');

      const known = await request(app()).post('/v1/rule-sets').send(body(scopeType, KNOWN[scopeType]));
      expect(known.status).toBe(201);
    },
  );
});
