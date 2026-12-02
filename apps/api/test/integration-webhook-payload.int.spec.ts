// The generic inbound webhook (API-INT-006) keeps what it stores masked, against a real database (integrations lane close-out). A provider's payload is
// stored through the same masking the call log uses, except for the one provider whose own subscriber reads the raw payload back (bank-statement analysis,
// P4-15), which is a named debt of its owner. Synthetic data only.
import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { RAW_PAYLOAD_PROVIDERS, storedWebhookPayload } from '../src/modules/integrations/inbound-webhooks';

let env: IsolationEnv;
const SIGNING = 'synthetic-provider-signing-secret';
const PAYLOAD = {
  reference: 'ref_1',
  status: 'DONE',
  applicant: {
    name: 'Synthetic Person',
    mobile: '+919999900001',
    email: 'synthetic.person@example.test',
    address: '12 Quiet Lane, Camp',
    pincode: '411001',
  },
  report: { accountNumber: '000011114567', averageBalance: '42300.00' },
  pan: 'ABCDE1234F',
  message: 'ok',
};

beforeAll(async () => {
  env = await startIsolationEnv();
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  for (const [path, provider, connection] of [
    ['cpi_pay_acme', 'acme', 'conn_pay_acme'],
    ['cpi_pay_bank', 'mock_banking', 'conn_pay_bank'],
  ] as const) {
    await q(
      `insert into app.public_entry_index (connection_path_id, tenant_id, provider, connection_id, signing_secret) values ($1, $2, $3, $4, $5)`,
      [path, env.A.tenantId, provider, connection, SIGNING],
    );
  }
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const send = (provider: string, path: string, id: string) => {
  const raw = JSON.stringify(PAYLOAD);
  const ts = Math.floor(Date.now() / 1000);
  const signature = `v1=${crypto.createHmac('sha256', SIGNING).update(`${ts}.`).update(raw).digest('hex')}`;
  return request(env.anonymousApp())
    .post(`/public/v1/webhooks/${provider}/${path}`)
    .set('Content-Type', 'application/json')
    .set('X-Webhook-Id', id)
    .set('X-Webhook-Timestamp', String(ts))
    .set('X-Webhook-Signature', signature)
    .send(raw);
};
const stored = async (provider: string, id: string) =>
  (
    await env.admin.query(
      `select payload from app.inbound_webhook where tenant_id = $1 and provider = $2 and provider_event_id = $3`,
      [env.A.tenantId, provider, id],
    )
  ).rows[0]!.payload as Record<string, unknown>;

describe('TEST-INT-WHK inbound webhook payloads are stored masked', () => {
  it('TEST-INT-WHK-01 the payload of an ordinary provider is stored with its name, e-mail, mobile, address, account number and PAN masked, and its other fields kept', async () => {
    const res = await send('acme', 'cpi_pay_acme', 'evt_pay_1');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const payload = await stored('acme', 'evt_pay_1');
    expect(payload).toEqual({
      reference: 'ref_1',
      status: 'DONE',
      applicant: {
        name: 'S*** P***',
        mobile: '********0001',
        email: 's***@example.test',
        address: '[ADDRESS]',
        pincode: '411001',
      },
      report: { accountNumber: '********4567', averageBalance: '42300.00' },
      pan: 'ABCDE****F',
      message: 'ok',
    });
    const text = JSON.stringify(payload);
    for (const secret of [
      'Synthetic Person',
      '+919999900001',
      'synthetic.person',
      'Quiet Lane',
      '000011114567',
      'ABCDE1234F',
    ]) {
      expect(text, secret).not.toContain(secret);
    }
  });

  it('TEST-INT-WHK-02 the one provider whose subscriber reads the raw payload back is stored as it came, and that list is exactly the named debt', async () => {
    expect(RAW_PAYLOAD_PROVIDERS).toEqual(['MOCK_BANKING']);
    const res = await send('mock_banking', 'cpi_pay_bank', 'evt_pay_2');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await stored('mock_banking', 'evt_pay_2')).toEqual(PAYLOAD);
  });

  it('TEST-INT-WHK-03 the rule is by provider and case does not matter; a payload that is not an object is stored as an empty object', () => {
    expect((storedWebhookPayload('mock_banking', PAYLOAD) as { pan: string }).pan).toBe('ABCDE1234F');
    expect((storedWebhookPayload('Acme', PAYLOAD) as { pan: string }).pan).toBe('ABCDE****F');
    expect(storedWebhookPayload('acme', undefined)).toEqual({});
    expect(storedWebhookPayload('MOCK_BANKING', undefined)).toEqual({});
  });
});
