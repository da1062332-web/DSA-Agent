// TEST-FRM-PORT: FormIdentityPort, the part of the bank form's identity details that lives in the customers lane. A fake database answers
// the three reads with rows holding real ciphertexts, so the decryption, the customer scope check and the audit rows are the real code.
import type { AuditEventInput, PermissionGrant, RequestContext, Tx } from '@dsa/contracts';
import {
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type CompiledQuery,
  type DatabaseConnection,
  type Driver,
  type QueryResult,
} from 'kysely';
import { describe, expect, it } from 'vitest';
import { createFormIdentityPort } from '../src/modules/crm/customers/form-identity-port';
import { encryptIdentityField } from '../src/modules/crm/customers/identity-crypto';
import { testPrincipal } from './support/fake-auth';

const TENANT = 'ten_01JTESTTENANT00000000000000';
const PAN = 'ZZZPZ9999Z';
const DOB = '1988-03-14';
const MOBILE = '9876543210';
const EMAIL = 'asha.synthetic@example.com';
const REASON = 'Submission to the banking partner';

const customer = (id: string, createdBy = 'usr_other') => ({
  id,
  tenant_id: TENANT,
  party_type: 'INDIVIDUAL',
  full_name: 'Synthetic Person',
  home_branch_id: 'br_1',
  status: 'ACTIVE',
  created_by: createdBy,
});

function run(opts: {
  customers: ReturnType<typeof customer>[];
  identity: { customer_id: string; pan_ciphertext: Buffer | null; dob_ciphertext: Buffer | null }[];
  contacts: { customer_id: string; kind: string; value: string }[];
  grants?: PermissionGrant[];
}) {
  const queries: string[] = [];
  const audit: AuditEventInput[] = [];
  const db = new Kysely<unknown>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createQueryCompiler: () => new PostgresQueryCompiler(),
      createIntrospector: (d) => new PostgresIntrospector(d),
      createDriver: (): Driver => ({
        async init() {},
        async acquireConnection(): Promise<DatabaseConnection> {
          return {
            async executeQuery<R>(q: CompiledQuery): Promise<QueryResult<R>> {
              queries.push(q.sql);
              let rows: unknown[] = [];
              if (q.sql.includes('from customer_identity')) rows = opts.identity;
              else if (q.sql.includes('from customer_contact_point')) rows = opts.contacts;
              else if (q.sql.includes('from customer ')) rows = opts.customers;
              return { rows: rows as R[] };
            },
            // eslint-disable-next-line require-yield
            async *streamQuery() {
              throw new Error('not used');
            },
          };
        },
        async beginTransaction() {},
        async commitTransaction() {},
        async rollbackTransaction() {},
        async releaseConnection() {},
        async destroy() {},
      }),
    },
  });
  const ctx = {
    principal: testPrincipal({
      grants: opts.grants ?? [{ code: 'customer.reveal_sensitive', scope: 'TENANT', branchIds: [] }],
    }),
    correlationId: 'corr_1',
    now: new Date(),
  } as RequestContext;
  const port = createFormIdentityPort({
    audit: {
      record: async (_tx, _ctx, e) => {
        audit.push(e);
        return `aud_${audit.length}`;
      },
    },
  });
  return { port, tx: db as unknown as Tx, ctx, queries, audit };
}

const stored = (id: string) => ({
  customer_id: id,
  pan_ciphertext: encryptIdentityField(TENANT, id, 'PAN', PAN),
  dob_ciphertext: encryptIdentityField(TENANT, id, 'DATE_OF_BIRTH', DOB),
});

describe('TEST-FRM-PORT FormIdentityPort', () => {
  it('TEST-FRM-PORT-01 decrypts the PAN and date of birth, reads the primary mobile and email, and audits each customer by field name', async () => {
    const { port, tx, ctx, audit } = run({
      customers: [customer('cus_a'), customer('cus_b')],
      identity: [stored('cus_a'), stored('cus_b')],
      contacts: [
        { customer_id: 'cus_a', kind: 'MOBILE', value: MOBILE },
        { customer_id: 'cus_a', kind: 'EMAIL', value: EMAIL },
      ],
    });
    const out = await port.readForForm(tx, ctx, ['cus_a', 'cus_b', 'cus_a'], REASON);
    expect(out).toEqual([
      { customerId: 'cus_a', pan: PAN, dateOfBirth: DOB, mobile: MOBILE, email: EMAIL },
      { customerId: 'cus_b', pan: PAN, dateOfBirth: DOB, mobile: null, email: null },
    ]);
    expect(audit).toHaveLength(2);
    expect(audit[0]).toMatchObject({
      action: 'customer.sensitive_revealed',
      entityType: 'CUSTOMER',
      entityId: 'cus_a',
      reason: REASON,
      permissionUsed: 'customer.reveal_sensitive',
      after: { fields: ['PAN', 'DATE_OF_BIRTH', 'MOBILE', 'EMAIL'], via: 'BANK_FORM' },
    });
    expect(audit[1]).toMatchObject({ entityId: 'cus_b', after: { fields: ['PAN', 'DATE_OF_BIRTH'] } });
    const text = JSON.stringify(audit);
    for (const value of [PAN, DOB, MOBILE, EMAIL]) expect(text).not.toContain(value);
  });

  it('TEST-FRM-PORT-02 a customer with nothing recorded comes back with every value null and an audit row naming no field', async () => {
    const { port, tx, ctx, audit } = run({ customers: [customer('cus_a')], identity: [], contacts: [] });
    expect(await port.readForForm(tx, ctx, ['cus_a'], REASON)).toEqual([
      { customerId: 'cus_a', pan: null, dateOfBirth: null, mobile: null, email: null },
    ]);
    expect(audit[0]).toMatchObject({ after: { fields: [] } });
  });

  it('TEST-FRM-PORT-03 a customer outside the caller customer.reveal_sensitive scope is left out: no values, no audit row, no further read', async () => {
    const { port, tx, ctx, audit, queries } = run({
      customers: [customer('cus_a', 'usr_someone_else')],
      identity: [stored('cus_a')],
      contacts: [],
      grants: [{ code: 'customer.reveal_sensitive', scope: 'OWN', branchIds: [] }],
    });
    expect(await port.readForForm(tx, ctx, ['cus_a'], REASON)).toEqual([]);
    expect(audit).toEqual([]);
    expect(queries.some((q) => q.includes('customer_identity'))).toBe(false);
  });

  it('TEST-FRM-PORT-04 without the permission nothing is read, and an empty list asks the database nothing', async () => {
    const none = run({
      customers: [customer('cus_a')],
      identity: [stored('cus_a')],
      contacts: [],
      grants: [],
    });
    expect(await none.port.readForForm(none.tx, none.ctx, ['cus_a'], REASON)).toEqual([]);
    expect(none.audit).toEqual([]);
    const empty = run({ customers: [], identity: [], contacts: [] });
    expect(await empty.port.readForForm(empty.tx, empty.ctx, [], REASON)).toEqual([]);
    expect(empty.queries).toEqual([]);
  });

  it("TEST-FRM-PORT-05 a ciphertext moved to another customer row does not decrypt, so it cannot show the wrong person's PAN", async () => {
    const { port, tx, ctx, audit } = run({
      customers: [customer('cus_b')],
      identity: [{ ...stored('cus_a'), customer_id: 'cus_b' }],
      contacts: [],
    });
    await expect(port.readForForm(tx, ctx, ['cus_b'], REASON)).rejects.toThrow();
    expect(audit).toEqual([]);
  });
});
